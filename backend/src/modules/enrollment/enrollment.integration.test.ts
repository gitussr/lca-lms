import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser, type SeedUserOptions } from '../../test/seed.js';
import type { Enrollment } from './enrollment.service.js';

/**
 * F-501 / F-502 against a real database. Who may call the route is covered by
 * `enrollment.routes.test.ts`.
 */

const URL = '/api/v1/admin/enrollments';
const COURSES = '/api/v1/admin/courses';
const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'admin: enroll a student, change enrollment status (F-501, F-502)',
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
      courseId = await course('python');
    });
    t.afterEach(async () => {
      await app.close();
    });

    async function course(slug: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: COURSES,
        headers: fromSpa,
        payload: { title: slug, slug },
      });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().course.id as string;
    }
    const courseAction = async (id: string, action: 'publish' | 'archive') => {
      const res = await app.inject({
        method: 'POST',
        url: `${COURSES}/${id}/${action}`,
        headers: fromSpa,
      });
      assert.equal(res.statusCode, 200, res.body);
    };
    const student = async (options: SeedUserOptions = {}): Promise<string> =>
      (await seedUser(db.pool, { role: 'student', ...options })).user.id;
    const enroll = (studentId: string, id = courseId) =>
      app.inject({
        method: 'POST',
        url: URL,
        headers: fromSpa,
        payload: { studentId, courseId: id },
      });
    const fieldOf = (res: Awaited<ReturnType<typeof enroll>>) =>
      (res.json().error.details.fields as { path: string; message: string }[])[0];
    const rowCount = async () =>
      Number(
        (await db.pool.query<{ n: string }>('SELECT count(*) AS n FROM enrollments')).rows[0]!.n,
      );

    await t.test('enroll: 201, active, recorded with the admin; logged', async () => {
      const id = await student({ fullName: 'Riya Das', email: 'riya@example.test' });
      await courseAction(courseId, 'publish');

      const res = await enroll(id);
      assert.equal(res.statusCode, 201, res.body);
      const enrollment = res.json().enrollment as Enrollment;
      assert.equal(enrollment.status, 'active');
      assert.deepEqual(enrollment.student, {
        id,
        fullName: 'Riya Das',
        email: 'riya@example.test',
        status: 'active',
      });
      assert.deepEqual(enrollment.course, {
        id: courseId,
        title: 'python',
        slug: 'python',
        status: 'published',
      });
      assert.ok(!Number.isNaN(Date.parse(enrollment.enrolledAt)));
      assert.deepEqual(
        Object.keys(enrollment).sort(),
        ['course', 'createdAt', 'enrolledAt', 'id', 'status', 'student', 'updatedAt'],
        'allow-listed fields only',
      );

      const { rows } = await db.pool.query(
        'SELECT student_id, course_id, status, enrolled_by, deleted_at FROM enrollments',
      );
      assert.deepEqual(rows, [
        {
          student_id: id,
          course_id: courseId,
          status: 'active',
          enrolled_by: adminId,
          deleted_at: null,
        },
      ]);

      const logged = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'admin.enrollment.created');
      assert.equal(logged.length, 1);
      const { actorId, enrollmentId, studentId, courseId: loggedCourse } = logged[0]!;
      assert.deepEqual(
        { actorId, enrollmentId, studentId, courseId: loggedCourse },
        { actorId: adminId, enrollmentId: enrollment.id, studentId: id, courseId },
      );
      assert.ok(!JSON.stringify(logged[0]).includes('riya@example.test'), 'no email in the log');
    });

    await t.test('draft course and pending student can be enrolled', async () => {
      const pending = await student({ status: 'pending' });
      const res = await enroll(pending);
      assert.equal(res.statusCode, 201, res.body);
      const enrollment = res.json().enrollment as Enrollment;
      assert.equal(enrollment.course.status, 'draft');
      assert.equal(enrollment.student.status, 'pending');
    });

    await t.test('duplicate → 409 ENROLLMENT_EXISTS, whatever the status', async () => {
      const id = await student();
      assert.equal((await enroll(id)).statusCode, 201);

      const dup = await enroll(id.toUpperCase());
      assert.equal(dup.statusCode, 409, dup.body);
      assert.equal(dup.json().error.code, 'ENROLLMENT_EXISTS');
      assert.equal(fieldOf(dup)?.path, 'studentId');

      await db.pool.query(`UPDATE enrollments SET status = 'withdrawn'`);
      const again = await enroll(id);
      assert.equal(again.statusCode, 409);
      assert.equal(again.json().error.code, 'ENROLLMENT_EXISTS');
      assert.equal(await rowCount(), 1);

      // The same student in another course is a different enrollment.
      assert.equal((await enroll(id, await course('web-dev'))).statusCode, 201);
      // A soft-deleted row no longer blocks a new one.
      await db.pool.query(`UPDATE enrollments SET deleted_at = now() WHERE course_id = $1`, [
        courseId,
      ]);
      assert.equal((await enroll(id)).statusCode, 201);
    });

    await t.test('archived course → 409, nothing written', async () => {
      const id = await student();
      await courseAction(courseId, 'archive');
      const res = await enroll(id);
      assert.equal(res.statusCode, 409, res.body);
      assert.equal(res.json().error.code, 'CONFLICT');
      assert.equal(await rowCount(), 0);
    });

    await t.test('unknown course → 400 field error on courseId', async () => {
      const res = await enroll(await student(), UNKNOWN);
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, 'VALIDATION_ERROR');
      assert.equal(fieldOf(res)?.path, 'courseId');
    });

    await t.test('inactive, archived, unknown or non-student → 400 on studentId', async () => {
      const inactive = await student({ status: 'inactive' });
      const res = await enroll(inactive);
      assert.equal(res.statusCode, 400);
      assert.equal(fieldOf(res)?.path, 'studentId');
      assert.match(fieldOf(res)!.message, /inactive/);

      for (const id of [
        await student({ deletedAt: new Date() }),
        (await seedUser(db.pool, { role: 'teacher' })).user.id,
        adminId,
        UNKNOWN,
      ]) {
        const refused = await enroll(id);
        assert.equal(refused.statusCode, 400, id);
        assert.equal(fieldOf(refused)?.path, 'studentId');
        assert.equal(fieldOf(refused)?.message, 'is not a student who can be enrolled');
      }
      assert.equal(await rowCount(), 0);
    });

    await t.test('the database refuses a non-student and a second live row', async () => {
      const teacherId = (await seedUser(db.pool, { role: 'teacher' })).user.id;
      await assert.rejects(
        db.pool.query(
          'INSERT INTO enrollments (student_id, course_id, enrolled_by) VALUES ($1, $2, $3)',
          [teacherId, courseId, adminId],
        ),
        { code: '23503' },
      );
      const id = await student();
      const insert = () =>
        db.pool.query(
          'INSERT INTO enrollments (student_id, course_id, enrolled_by) VALUES ($1, $2, $3)',
          [id, courseId, adminId],
        );
      await insert();
      await assert.rejects(insert(), { code: '23505' });
      await assert.rejects(db.pool.query(`UPDATE enrollments SET status = 'paused'`), {
        code: '23514',
      });
    });

    // ---- F-502: status changes -------------------------------------------

    const setStatus = (id: string, status: string) =>
      app.inject({
        method: 'PATCH',
        url: `${URL}/${id}`,
        headers: fromSpa,
        payload: { status },
      });
    async function enrolled(studentId?: string): Promise<Enrollment> {
      const res = await enroll(studentId ?? (await student()));
      assert.equal(res.statusCode, 201, res.body);
      return res.json().enrollment as Enrollment;
    }
    const statusChanges = () =>
      raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'admin.enrollment.status_changed');

    await t.test('status: any to any; the row (and its progress) is kept; logged', async () => {
      const before = await enrolled();
      const { rows: original } = await db.pool.query(
        'SELECT id, student_id, course_id, enrolled_at, enrolled_by FROM enrollments',
      );

      const path = ['suspended', 'active', 'completed', 'withdrawn', 'suspended', 'active'];
      let from = 'active';
      for (const to of path) {
        const res = await setStatus(before.id, to);
        assert.equal(res.statusCode, 200, `${from} → ${to}: ${res.body}`);
        const after = res.json().enrollment as Enrollment;
        assert.equal(after.status, to);
        assert.equal(after.id, before.id);
        assert.equal(after.enrolledAt, before.enrolledAt);
        from = to;
      }

      const { rows } = await db.pool.query(
        'SELECT id, student_id, course_id, enrolled_at, enrolled_by FROM enrollments',
      );
      assert.deepEqual(rows, original, 'same single row, nothing deleted or re-created');

      const logged = statusChanges();
      assert.deepEqual(
        logged.map((l) => [l.from, l.to]),
        [
          ['active', 'suspended'],
          ['suspended', 'active'],
          ['active', 'completed'],
          ['completed', 'withdrawn'],
          ['withdrawn', 'suspended'],
          ['suspended', 'active'],
        ],
      );
      const { actorId, enrollmentId, studentId, courseId: loggedCourse } = logged[0]!;
      assert.deepEqual(
        { actorId, enrollmentId, studentId, courseId: loggedCourse },
        { actorId: adminId, enrollmentId: before.id, studentId: before.student.id, courseId },
      );
    });

    await t.test('status: the same status again is a no-op, not logged', async () => {
      const { id, updatedAt } = await enrolled();
      const res = await setStatus(id, 'active');
      assert.equal(res.statusCode, 200, res.body);
      assert.equal((res.json().enrollment as Enrollment).updatedAt, updatedAt);
      assert.equal(statusChanges().length, 0);
    });

    await t.test('withdrawn = unenrolled; re-enroll by setting active again', async () => {
      const studentId = await student();
      const { id } = await enrolled(studentId);
      assert.equal((await setStatus(id, 'withdrawn')).statusCode, 200);
      assert.equal((await enroll(studentId)).json().error.code, 'ENROLLMENT_EXISTS');
      const res = await setStatus(id, 'active');
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(await rowCount(), 1);
    });

    await t.test('status: back to active needs an enrollable student', async () => {
      const studentId = await student();
      const { id } = await enrolled(studentId);
      assert.equal((await setStatus(id, 'suspended')).statusCode, 200);

      await db.pool.query(`UPDATE users SET status = 'inactive' WHERE id = $1`, [studentId]);
      const inactive = await setStatus(id, 'active');
      assert.equal(inactive.statusCode, 400, inactive.body);
      assert.equal(fieldOf(inactive)?.path, 'status');
      assert.match(fieldOf(inactive)!.message, /inactive/);
      // Taking access away is never blocked.
      assert.equal((await setStatus(id, 'withdrawn')).statusCode, 200);

      await db.pool.query(`UPDATE users SET status = 'active', deleted_at = now() WHERE id = $1`, [
        studentId,
      ]);
      const archived = await setStatus(id, 'active');
      assert.equal(archived.statusCode, 400);
      assert.match(fieldOf(archived)!.message, /archived/);
      assert.equal((await setStatus(id, 'completed')).statusCode, 200);

      // A pending student may be active, as at enrollment.
      const pending = await enrolled(await student({ status: 'pending' }));
      assert.equal((await setStatus(pending.id, 'suspended')).statusCode, 200);
      assert.equal((await setStatus(pending.id, 'active')).statusCode, 200);
    });

    await t.test('status: archived course → 409, nothing changes', async () => {
      const { id } = await enrolled();
      await courseAction(courseId, 'archive');
      const res = await setStatus(id, 'withdrawn');
      assert.equal(res.statusCode, 409, res.body);
      assert.equal(res.json().error.code, 'CONFLICT');
      const { rows } = await db.pool.query('SELECT status FROM enrollments');
      assert.deepEqual(rows, [{ status: 'active' }]);
    });

    await t.test('status: unknown or soft-deleted enrollment → 404', async () => {
      const unknown = await setStatus(UNKNOWN, 'suspended');
      assert.equal(unknown.statusCode, 404);
      assert.equal(unknown.json().error.code, 'NOT_FOUND');

      const { id } = await enrolled();
      await db.pool.query('UPDATE enrollments SET deleted_at = now()');
      assert.equal((await setStatus(id, 'suspended')).statusCode, 404);
    });
  },
);
