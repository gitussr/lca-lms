import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from '../auth/login-throttle.js';

/**
 * F-202 against a real database, signed in as a real admin. The shared
 * account logic is exercised in depth by `students.integration.test.ts`;
 * these tests pin the teacher side and the line between the two rosters.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const BASE = '/api/v1/admin/teachers';

interface Teacher {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: string;
  archivedAt: string | null;
}

const reachable = await isServerReachable();

test(
  'admin: manage teachers (F-202)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    let adminSid: string;

    async function signIn(email: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200, res.body);
      return res.cookies.find((c) => c.name === COOKIE)!.value;
    }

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
      const { user } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      adminSid = await signIn(user.email);
    });
    t.afterEach(async () => {
      await app.close();
    });

    const headers = (sid = adminSid) => ({ ...fromSpa, cookie: `${COOKIE}=${sid}` });
    const create = (payload: object) =>
      app.inject({ method: 'POST', url: BASE, headers: headers(), payload });
    const list = (query = '') => app.inject({ url: `${BASE}${query}`, headers: headers() });
    const get = (id: string) => app.inject({ url: `${BASE}/${id}`, headers: headers() });
    const patch = (id: string, payload: object) =>
      app.inject({ method: 'PATCH', url: `${BASE}/${id}`, headers: headers(), payload });
    const archive = (id: string) =>
      app.inject({ method: 'POST', url: `${BASE}/${id}/archive`, headers: headers() });

    async function created(payload: object): Promise<Teacher> {
      const res = await create(payload);
      assert.equal(res.statusCode, 201, res.body);
      return res.json().teacher as Teacher;
    }

    await t.test('create: pending teacher + teacher profile in one go', async () => {
      const res = await create({
        fullName: ' Meera Sen ',
        email: 'Meera@Example.TEST',
        phone: '+91 90000 11111',
      });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      const teacher = res.json().teacher as Teacher;
      assert.equal(teacher.fullName, 'Meera Sen');
      assert.equal(teacher.email, 'meera@example.test');
      assert.equal(teacher.status, 'pending');

      const { rows } = await db.pool.query<{
        role: string;
        password_hash: string | null;
        teacher_profiles: string;
        student_profiles: string;
      }>(
        `SELECT u.role, u.password_hash,
                (SELECT count(*) FROM teacher_profiles p WHERE p.user_id = u.id) AS teacher_profiles,
                (SELECT count(*) FROM student_profiles p WHERE p.user_id = u.id) AS student_profiles
           FROM users u WHERE u.id = $1`,
        [teacher.id],
      );
      assert.deepEqual(rows[0], {
        role: 'teacher',
        password_hash: null,
        teacher_profiles: '1',
        student_profiles: '0',
      });
    });

    await t.test('never grants admin: role and status in the body are ignored', async () => {
      const teacher = await created({
        fullName: 'Sneaky',
        email: 'sneaky@example.test',
        role: 'admin',
        status: 'active',
      });
      assert.equal(teacher.status, 'pending');
      const edited = await patch(teacher.id, { fullName: 'Still Sneaky', role: 'admin' });
      assert.equal(edited.statusCode, 200, edited.body);

      const { rows } = await db.pool.query<{ role: string; status: string }>(
        'SELECT role, status FROM users WHERE id = $1',
        [teacher.id],
      );
      assert.deepEqual(rows[0], { role: 'teacher', status: 'pending' });
      const admins = await db.pool.query("SELECT 1 FROM users WHERE role = 'admin'");
      assert.equal(admins.rows.length, 1, 'only the seeded admin');
    });

    await t.test('duplicate email, across roles and any case, is 409 EMAIL_TAKEN', async () => {
      const { user: student } = await seedUser(db.pool, { role: 'student' });
      const dup = await create({ fullName: 'Other', email: student.email.toUpperCase() });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'EMAIL_TAKEN');

      await created({ fullName: 'Meera', email: 'meera@example.test' });
      assert.equal(
        (await create({ fullName: 'Again', email: 'MEERA@example.test' })).statusCode,
        409,
      );
      const { rows } = await db.pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM users WHERE role = 'teacher'",
      );
      assert.equal(rows[0]?.n, '1', 'nothing half-created');
    });

    await t.test('list: only teachers, paginated, searchable', async () => {
      for (let i = 0; i < 3; i += 1) {
        await created({ fullName: `Teacher ${i}`, email: `t${i}@example.test` });
      }
      await seedUser(db.pool, { role: 'student', fullName: 'Teacher Lookalike' });

      const res = await list('?pageSize=2');
      assert.equal(res.statusCode, 200);
      const body = res.json() as { items: Teacher[]; total: number };
      assert.equal(body.total, 3, 'students never appear in the teacher list');
      assert.deepEqual(
        body.items.map((x) => x.fullName),
        ['Teacher 2', 'Teacher 1'],
      );
      const found = (await list('?q=t1%40')).json() as { items: Teacher[] };
      assert.deepEqual(
        found.items.map((x) => x.fullName),
        ['Teacher 1'],
      );
    });

    await t.test('the rosters are separate: a teacher id is 404 under students', async () => {
      const teacher = await created({ fullName: 'Meera', email: 'meera@example.test' });
      const { user: student } = await seedUser(db.pool, { role: 'student' });

      assert.equal((await get(teacher.id)).statusCode, 200);
      assert.equal((await get(student.id)).statusCode, 404);
      assert.equal((await patch(student.id, { fullName: 'X' })).statusCode, 404);
      assert.equal((await archive(student.id)).statusCode, 404);
      const viaStudents = await app.inject({
        url: `/api/v1/admin/students/${teacher.id}`,
        headers: headers(),
      });
      assert.equal(viaStudents.statusCode, 404);
    });

    await t.test('edit and archive: soft delete that signs the teacher out', async () => {
      const { user: teacher } = await seedUser(db.pool, { role: 'teacher', password: PASSWORD });
      const teacherSid = await signIn(teacher.email);

      // A signed-in teacher cannot use the admin endpoints, even on themselves.
      const self = await app.inject({ url: `${BASE}/${teacher.id}`, headers: headers(teacherSid) });
      assert.equal(self.statusCode, 403);

      const edited = await patch(teacher.id, { phone: '555 0100' });
      assert.equal(edited.statusCode, 200, edited.body);
      assert.equal(edited.json().teacher.phone, '555 0100');

      const res = await archive(teacher.id);
      assert.equal(res.statusCode, 200);
      assert.ok(res.json().teacher.archivedAt);
      const me = await app.inject({ url: '/api/v1/auth/me', headers: headers(teacherSid) });
      assert.equal(me.statusCode, 401, 'signed out at once');

      const { rows } = await db.pool.query('SELECT 1 FROM users WHERE id = $1', [teacher.id]);
      assert.equal(rows.length, 1, 'never hard-deleted');
      assert.equal(((await list()).json() as { total: number }).total, 0);

      const line = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'admin.account.archived');
      assert.equal(line?.targetRole, 'teacher');
    });
  },
);
