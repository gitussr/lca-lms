import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import type { CourseRoster, Enrollment } from './enrollment.service.js';

/**
 * F-503 against a real database: the admin list and the teacher roster. Who
 * may call each route is covered by `enrollment.routes.test.ts`.
 */

const ADMIN = '/api/v1/admin';
const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'enrollment lists (F-503)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let adminId: string;

    t.beforeEach(async () => {
      await db.reset();
      app = await buildApp({ services: { pool: db.pool } });
      adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
      actAs(app, { ...fakeAuthenticatedUser('admin'), id: adminId });
    });
    t.afterEach(async () => {
      await app.close();
    });

    async function call(method: 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) {
      const res = await app.inject({ method, url: `${ADMIN}${url}`, headers: fromSpa, payload });
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.json();
    }
    const course = async (slug: string): Promise<string> =>
      (await call('POST', '/courses', { title: slug, slug })).course.id as string;
    const student = async (fullName: string): Promise<string> =>
      (await seedUser(db.pool, { role: 'student', fullName })).user.id;
    const teacher = async (fullName = 'Teacher'): Promise<string> =>
      (await seedUser(db.pool, { role: 'teacher', fullName })).user.id;
    const enroll = async (studentId: string, courseId: string): Promise<string> =>
      (await call('POST', '/enrollments', { studentId, courseId })).enrollment.id as string;
    const list = async (query = '') => {
      const res = await app.inject({ url: `${ADMIN}/enrollments${query}` });
      assert.equal(res.statusCode, 200, res.body);
      return res.json() as { items: Enrollment[]; total: number; page: number; pageSize: number };
    };

    /** The roster as `teacherId` sees it: a fresh app, since actAs is fixed per app. */
    async function roster(
      teacherId: string,
      courseId: string,
      query = '',
      logs?: string[],
    ): Promise<LightMyRequestResponse> {
      const teacherApp = await buildApp({
        ...(logs
          ? { logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } } }
          : {}),
        services: { pool: db.pool },
      });
      actAs(teacherApp, { ...fakeAuthenticatedUser('teacher'), id: teacherId });
      try {
        return await teacherApp.inject({
          url: `/api/v1/teacher/courses/${courseId}/students${query}`,
        });
      } finally {
        await teacherApp.close();
      }
    }

    await t.test('admin list: filters by course, student and status; by name', async () => {
      const python = await course('python');
      const web = await course('web-dev');
      const zoe = await student('Zoe');
      const amit = await student('amit');
      const e1 = await enroll(zoe, python);
      await enroll(amit, python);
      await enroll(zoe, web);
      await call('PATCH', `/enrollments/${e1}`, { status: 'suspended' });

      const all = await list();
      assert.equal(all.total, 3);
      assert.deepEqual(
        all.items.map((e) => [e.student.fullName, e.course.slug]),
        [
          ['amit', 'python'],
          ['Zoe', 'python'],
          ['Zoe', 'web-dev'],
        ],
        'by name, case-insensitive, then course',
      );

      assert.deepEqual(
        (await list(`?courseId=${python}`)).items.map((e) => e.student.id),
        [amit, zoe],
      );
      assert.deepEqual(
        (await list(`?studentId=${zoe}`)).items.map((e) => e.course.id),
        [python, web],
      );
      const suspended = await list(`?courseId=${python}&status=suspended`);
      assert.deepEqual(
        suspended.items.map((e) => [e.id, e.status]),
        [[e1, 'suspended']],
      );
      assert.equal((await list(`?courseId=${UNKNOWN}`)).total, 0);

      // Soft-deleted rows never appear.
      await db.pool.query('UPDATE enrollments SET deleted_at = now() WHERE id = $1', [e1]);
      assert.equal((await list()).total, 2);
    });

    await t.test('admin list: paginated', async () => {
      const c = await course('python');
      for (const name of ['A', 'B', 'C', 'D', 'E']) await enroll(await student(name), c);
      const p2 = await list('?pageSize=2&page=2');
      assert.equal(p2.total, 5);
      assert.deepEqual(
        p2.items.map((e) => e.student.fullName),
        ['C', 'D'],
      );
      assert.equal((await list('?pageSize=2&page=4')).items.length, 0);
    });

    await t.test('roster: assigned teacher sees names and statuses only', async () => {
      const c = await course('python');
      const meera = await teacher('Meera');
      const co = await teacher('Co');
      await call('PUT', `/courses/${c}/teachers`, { teacherIds: [meera, co] });
      const riya = await student('Riya');
      const arjun = await student('Arjun');
      const kabir = await student('Kabir');
      await enroll(riya, c);
      const ea = await enroll(arjun, c);
      const ek = await enroll(kabir, c);
      await call('PATCH', `/enrollments/${ea}`, { status: 'suspended' });
      await call('PATCH', `/enrollments/${ek}`, { status: 'withdrawn' });

      for (const who of [meera, co]) {
        const res = await roster(who, c);
        assert.equal(res.statusCode, 200, res.body);
        const body = res.json() as CourseRoster;
        assert.deepEqual(body.course, { id: c, title: 'python' });
        assert.deepEqual(
          body.items.map((s) => [s.fullName, s.status]),
          [
            ['Arjun', 'suspended'],
            ['Riya', 'active'],
          ],
          'withdrawn left out by default',
        );
        assert.equal(body.total, 2);
        assert.deepEqual(Object.keys(body.items[0]!).sort(), [
          'enrolledAt',
          'enrollmentId',
          'fullName',
          'status',
        ]);
        assert.ok(!res.body.includes('@example.test'), 'no email anywhere in the response');
      }

      const withdrawn = (await roster(meera, c, '?status=withdrawn')).json() as CourseRoster;
      assert.deepEqual(
        withdrawn.items.map((s) => s.fullName),
        ['Kabir'],
      );
      const paged = (await roster(meera, c, '?pageSize=1&page=2')).json() as CourseRoster;
      assert.deepEqual([paged.total, paged.items.map((s) => s.fullName)], [2, ['Riya']]);
    });

    await t.test('roster: 403 unless assigned to the course right now', async () => {
      const mine = await course('mine');
      const theirs = await course('theirs');
      const meera = await teacher('Meera');
      const other = await teacher('Other');
      await call('PUT', `/courses/${mine}/teachers`, { teacherIds: [meera] });
      await call('PUT', `/courses/${theirs}/teachers`, { teacherIds: [other] });
      await enroll(await student('Riya'), theirs);

      const logs: string[] = [];
      for (const id of [theirs, UNKNOWN]) {
        const res = await roster(meera, id, '', logs);
        assert.equal(res.statusCode, 403, id);
        assert.equal(res.json().error.code, 'FORBIDDEN');
        assert.ok(!res.body.includes('Riya'));
      }
      const denied = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'access.roster.denied');
      assert.equal(denied.length, 2, 'each denial is logged');

      assert.equal((await roster(meera, mine)).statusCode, 200);
      // Unassigned → access ends on the next request.
      await call('PUT', `/courses/${mine}/teachers`, { teacherIds: [other] });
      assert.equal((await roster(meera, mine)).statusCode, 403);
      // Archived → no roster, even for the assigned teacher.
      assert.equal((await roster(other, mine)).statusCode, 200);
      await call('POST', `/courses/${mine}/archive`);
      assert.equal((await roster(other, mine)).statusCode, 403);
    });
  },
);
