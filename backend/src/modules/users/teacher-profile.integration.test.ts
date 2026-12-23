import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser, type SeedUserOptions } from '../../test/seed.js';
import { LoginThrottle } from '../auth/login-throttle.js';

/**
 * F-204 against a real database: teachers signed in for real, courses created
 * and assigned through the admin API (F-301/F-302).
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const URL = '/api/v1/me/profile';

interface AssignedCourse {
  id: string;
  title: string;
  slug: string;
  status: string;
  isPrimary: boolean;
}

const reachable = await isServerReachable();

test(
  'teacher: own profile and assigned courses (F-204)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: {
          pool: db.pool,
          sessions: new MemorySessionStore(),
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
        },
      });
    });
    t.afterEach(async () => {
      await app.close();
    });

    async function signIn(options: SeedUserOptions) {
      const { user } = await seedUser(db.pool, { ...options, password: PASSWORD });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email: user.email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200, res.body);
      const sid = res.cookies.find((c) => c.name === COOKIE)!.value;
      return { user, headers: { ...fromSpa, cookie: `${COOKIE}=${sid}` } };
    }

    /** An admin session that creates courses and assigns teachers to them. */
    async function asAdmin() {
      const { headers } = await signIn({ role: 'admin' });
      return {
        async course(title: string, slug: string, teacherIds: string[] = []): Promise<string> {
          const res = await app.inject({
            method: 'POST',
            url: '/api/v1/admin/courses',
            headers,
            payload: { title, slug },
          });
          assert.equal(res.statusCode, 201, res.body);
          const id = res.json().course.id as string;
          if (teacherIds.length > 0) await this.assign(id, teacherIds);
          return id;
        },
        async assign(courseId: string, teacherIds: string[]): Promise<void> {
          const res = await app.inject({
            method: 'PUT',
            url: `/api/v1/admin/courses/${courseId}/teachers`,
            headers,
            payload: { teacherIds },
          });
          assert.equal(res.statusCode, 200, res.body);
        },
        async archive(courseId: string): Promise<void> {
          const res = await app.inject({
            method: 'POST',
            url: `/api/v1/admin/courses/${courseId}/archive`,
            headers,
          });
          assert.equal(res.statusCode, 200, res.body);
        },
      };
    }

    const courses = async (headers: Record<string, string>): Promise<AssignedCourse[]> => {
      const res = await app.inject({ url: URL, headers });
      assert.equal(res.statusCode, 200, res.body);
      return res.json().courses as AssignedCourse[];
    };

    await t.test('view: own profile, and an empty course list before any assignment', async () => {
      const zoe = await signIn({ role: 'teacher', fullName: 'Zoe Das', phone: '98765 43210' });
      const res = await app.inject({ url: URL, headers: zoe.headers });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      const body = res.json();
      assert.deepEqual(Object.keys(body).sort(), ['courses', 'profile']);
      assert.deepEqual(Object.keys(body.profile).sort(), [
        'createdAt',
        'email',
        'fullName',
        'id',
        'phone',
        'status',
        'updatedAt',
      ]);
      assert.equal(body.profile.id, zoe.user.id);
      assert.equal(body.profile.fullName, 'Zoe Das');
      assert.equal(body.profile.phone, '98765 43210');
      assert.deepEqual(body.courses, []);
    });

    await t.test('a teacher sees only their own assignments', async () => {
      const zoe = await signIn({ role: 'teacher', fullName: 'Zoe' });
      const amit = await signIn({ role: 'teacher', fullName: 'Amit' });
      const admin = await asAdmin();
      const web = await admin.course('Web Design', 'web-design', [zoe.user.id, amit.user.id]);
      const python = await admin.course('python basics', 'python', [amit.user.id, zoe.user.id]);
      await admin.course('Excel', 'excel', [amit.user.id]);
      await admin.course('Tally', 'tally');

      // Sorted by title, case-insensitively; isPrimary is this teacher's own flag.
      assert.deepEqual(await courses(zoe.headers), [
        { id: python, title: 'python basics', slug: 'python', status: 'draft', isPrimary: false },
        { id: web, title: 'Web Design', slug: 'web-design', status: 'draft', isPrimary: true },
      ]);
      assert.deepEqual(
        (await courses(amit.headers)).map((c) => [c.slug, c.isPrimary]),
        [
          ['excel', true],
          ['python', true],
          ['web-design', false],
        ],
      );
    });

    await t.test('unassigning or archiving removes a course on the next request', async () => {
      const zoe = await signIn({ role: 'teacher' });
      const admin = await asAdmin();
      const web = await admin.course('Web', 'web', [zoe.user.id]);
      const ms = await admin.course('MS Office', 'ms-office', [zoe.user.id]);
      assert.equal((await courses(zoe.headers)).length, 2);

      await admin.assign(web, []);
      assert.deepEqual(
        (await courses(zoe.headers)).map((c) => c.id),
        [ms],
      );
      await admin.archive(ms);
      assert.deepEqual(await courses(zoe.headers), []);
    });

    await t.test('edit: name and phone only; courses come back with the profile', async () => {
      const zoe = await signIn({ role: 'teacher', fullName: 'Zoe' });
      const admin = await asAdmin();
      await admin.course('Web', 'web', [zoe.user.id]);

      const res = await app.inject({
        method: 'PATCH',
        url: URL,
        headers: zoe.headers,
        payload: {
          fullName: ' Zoe Das ',
          phone: '+91 90000 11111',
          email: 'new@example.test',
          role: 'admin',
          status: 'inactive',
        },
      });
      assert.equal(res.statusCode, 200, res.body);
      const body = res.json();
      assert.equal(body.profile.fullName, 'Zoe Das');
      assert.equal(body.profile.phone, '+91 90000 11111');
      assert.equal(body.courses.length, 1);

      const { rows } = await db.pool.query<{ email: string; role: string; status: string }>(
        'SELECT email, role, status FROM users WHERE id = $1',
        [zoe.user.id],
      );
      assert.deepEqual(rows[0], { email: zoe.user.email, role: 'teacher', status: 'active' });

      const line = raw.find((l) => l.includes('"me.profile.updated"'));
      assert.ok(line);
      assert.equal(JSON.parse(line).role, 'teacher');
      assert.doesNotMatch(line, /Zoe|90000 11111/, 'no PII in the log');
    });

    await t.test('no access to admin user- or course-management endpoints', async () => {
      const zoe = await signIn({ role: 'teacher' });
      const amit = await signIn({ role: 'teacher', fullName: 'Amit' });
      const admin = await asAdmin();
      const web = await admin.course('Web', 'web', [zoe.user.id]);

      for (const [method, url, payload] of [
        ['GET', '/api/v1/admin/teachers', undefined],
        ['GET', `/api/v1/admin/teachers/${amit.user.id}`, undefined],
        ['PATCH', `/api/v1/admin/teachers/${zoe.user.id}`, { fullName: 'Self' }],
        ['GET', '/api/v1/admin/students', undefined],
        ['GET', `/api/v1/admin/courses/${web}`, undefined],
        ['PUT', `/api/v1/admin/courses/${web}/teachers`, { teacherIds: [amit.user.id] }],
      ] as const) {
        const res = await app.inject({ method, url, headers: zoe.headers, payload });
        assert.equal(res.statusCode, 403, `${method} ${url}`);
      }
      assert.deepEqual(
        (await courses(zoe.headers)).map((c) => c.id),
        [web],
        'the assignment is unchanged',
      );
    });

    await t.test('students get no course list', async () => {
      const asha = await signIn({ role: 'student' });
      const res = await app.inject({ url: URL, headers: asha.headers });
      assert.equal(res.statusCode, 200, res.body);
      assert.deepEqual(Object.keys(res.json()), ['profile']);
    });
  },
);
