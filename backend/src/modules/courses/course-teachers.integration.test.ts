import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser, type SeedUserOptions } from '../../test/seed.js';
import { isTeacherAssigned } from './course-teachers.service.js';
import type { Course } from './courses.service.js';

/**
 * F-302 against a real database. Who may call the route is covered by
 * `courses.routes.test.ts`.
 */

const BASE = '/api/v1/admin/courses';
const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'admin: assign teachers to a course (F-302)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    let adminId: string;
    let courseId: string;

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: { pool: db.pool },
      });
      adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
      actAs(app, { ...fakeAuthenticatedUser('admin'), id: adminId });
      const res = await app.inject({
        method: 'POST',
        url: BASE,
        headers: fromSpa,
        payload: { title: 'Python', slug: 'python' },
      });
      assert.equal(res.statusCode, 201, res.body);
      courseId = res.json().course.id as string;
    });
    t.afterEach(async () => {
      await app.close();
    });

    const teacher = async (fullName: string, options: SeedUserOptions = {}): Promise<string> =>
      (await seedUser(db.pool, { role: 'teacher', fullName, ...options })).user.id;
    const put = (payload: object, id = courseId) =>
      app.inject({ method: 'PUT', url: `${BASE}/${id}/teachers`, headers: fromSpa, payload });
    async function assigned(payload: object): Promise<Course['teachers']> {
      const res = await put(payload);
      assert.equal(res.statusCode, 200, res.body);
      return (res.json().course as Course).teachers;
    }
    const current = async (): Promise<Course['teachers']> => {
      const res = await app.inject({ url: `${BASE}/${courseId}` });
      assert.equal(res.statusCode, 200, res.body);
      return (res.json().course as Course).teachers;
    };
    const changes = () =>
      raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'admin.course.teachers_changed');

    await t.test('assign: first is primary by default; view and list show them', async () => {
      assert.deepEqual(await current(), [], 'a new course has no teachers');
      const zoe = await teacher('Zoe', { email: 'zoe@example.test' });
      const amit = await teacher('Amit', { status: 'pending' });

      const teachers = await assigned({ teacherIds: [zoe, amit] });
      assert.deepEqual(teachers[0], {
        id: zoe,
        fullName: 'Zoe',
        email: 'zoe@example.test',
        status: 'active',
        isPrimary: true,
      });
      assert.equal(teachers[1]?.id, amit);
      assert.equal(teachers[1]?.isPrimary, false);
      assert.deepEqual(await current(), teachers);

      const list = await app.inject({ url: BASE });
      assert.deepEqual(list.json().items[0].teachers, teachers);

      const { rows } = await db.pool.query<{ assigned_by: string }>(
        'SELECT DISTINCT assigned_by FROM course_teacher',
      );
      assert.deepEqual(rows, [{ assigned_by: adminId }]);
    });

    await t.test('replace: primary moves, the rest stay, each change is logged', async () => {
      const a = await teacher('A');
      const b = await teacher('B');
      const c = await teacher('C');
      await assigned({ teacherIds: [a, b] });

      const moved = await assigned({ teacherIds: [a, b], primaryTeacherId: b.toUpperCase() });
      assert.deepEqual(
        moved.map((x) => [x.id, x.isPrimary]),
        [
          [b, true],
          [a, false],
        ],
      );
      const swapped = await assigned({ teacherIds: [c, a] });
      assert.deepEqual(
        swapped.map((x) => [x.id, x.isPrimary]),
        [
          [c, true],
          [a, false],
        ],
      );
      assert.equal(changes().length, 3);
      const last = changes()[2]!;
      assert.equal(last.actorId, adminId);
      assert.equal(last.courseId, courseId);
      assert.deepEqual(last.added, [c]);
      assert.deepEqual(last.removed, [b]);
      assert.equal(last.primaryTeacherId, c);

      await assigned({ teacherIds: [a, c], primaryTeacherId: c });
      assert.equal(changes().length, 3, 'the same list again is not a change');
    });

    await t.test('unassign: access to the course ends at once', async () => {
      const a = await teacher('A');
      const b = await teacher('B');
      await assigned({ teacherIds: [a, b] });
      assert.equal(await isTeacherAssigned(db.pool, a, courseId), true);
      assert.equal(await isTeacherAssigned(db.pool, a, UNKNOWN), false, 'other courses');

      await assigned({ teacherIds: [b] });
      assert.equal(await isTeacherAssigned(db.pool, a, courseId), false);
      assert.equal(await isTeacherAssigned(db.pool, b, courseId), true);

      assert.deepEqual(await assigned({ teacherIds: [] }), []);
      assert.equal(await isTeacherAssigned(db.pool, b, courseId), false);
    });

    await t.test('only existing, unarchived teachers; a bad id changes nothing', async () => {
      const a = await teacher('A');
      await assigned({ teacherIds: [a] });
      const ok = await teacher('Ok');
      const student = (await seedUser(db.pool, { role: 'student' })).user.id;
      const archived = await teacher('Gone', { deletedAt: new Date() });

      for (const bad of [student, adminId, archived, UNKNOWN]) {
        const res = await put({ teacherIds: [ok, bad] });
        assert.equal(res.statusCode, 400, bad);
        assert.deepEqual(res.json().error.details.fields, [
          {
            location: 'body',
            path: 'teacherIds.1',
            message: 'is not a teacher who can be assigned',
          },
        ]);
      }
      assert.deepEqual(
        (await current()).map((x) => x.id),
        [a],
      );
    });

    await t.test('the database itself refuses non-teachers and a second primary', async () => {
      const insert = (userId: string, role: string, primary: boolean) =>
        db.pool.query(
          `INSERT INTO course_teacher (course_id, teacher_id, teacher_role, is_primary, assigned_by)
           VALUES ($1, $2, $3, $4, $5)`,
          [courseId, userId, role, primary, adminId],
        );
      const student = (await seedUser(db.pool, { role: 'student' })).user.id;
      await assert.rejects(insert(student, 'teacher', false), { code: '23503' });
      await assert.rejects(insert(student, 'student', false), { code: '23514' });
      await insert(await teacher('A'), 'teacher', true);
      await assert.rejects(insert(await teacher('B'), 'teacher', true), { code: '23505' });
    });

    await t.test('a teacher archived later no longer shows', async () => {
      const a = await teacher('A');
      const b = await teacher('B');
      await assigned({ teacherIds: [a, b] });
      await db.pool.query('UPDATE users SET deleted_at = now() WHERE id = $1', [a]);
      assert.deepEqual(
        (await current()).map((x) => x.id),
        [b],
      );
      const after = await assigned({ teacherIds: [b] });
      assert.equal(after[0]?.isPrimary, true);
    });

    await t.test('concurrent changes: one list wins whole', async () => {
      const a = await teacher('A');
      const b = await teacher('B');
      const results = await Promise.all([
        put({ teacherIds: [a] }),
        put({ teacherIds: [b] }),
        put({ teacherIds: [a] }),
        put({ teacherIds: [b] }),
      ]);
      for (const res of results) assert.equal(res.statusCode, 200, res.body);
      const final = await current();
      assert.equal(final.length, 1);
      assert.equal(final[0]?.isPrimary, true);
    });

    await t.test('unknown course 404; archived course is read-only', async () => {
      const a = await teacher('A');
      await assigned({ teacherIds: [a] });
      assert.equal((await put({ teacherIds: [a] }, UNKNOWN)).statusCode, 404);

      const archive = await app.inject({
        method: 'POST',
        url: `${BASE}/${courseId}/archive`,
        headers: fromSpa,
      });
      assert.equal(archive.statusCode, 200);
      const res = await put({ teacherIds: [] });
      assert.equal(res.statusCode, 409);
      assert.equal(res.json().error.code, 'CONFLICT');
      assert.equal((await current()).length, 1, 'kept with the archived course');
    });
  },
);
