import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import { COURSE_STATUSES } from '../courses/courses.service.js';
import { canStudentAccessCourse, type StudentCourse } from './access.service.js';
import { ENROLLMENT_STATUSES } from './enrollment.service.js';

/**
 * F-504 against a real database: the access decision follows every change an
 * admin makes, at once, and `GET /me/courses` lists exactly what it allows.
 * This is also where F-303's "students see published only" and F-502's
 * "suspend blocks access, reactivate restores it" are tested.
 */

const ADMIN = '/api/v1/admin';
const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'enrollment authorization service (F-504)',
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
      asAdmin();
    });
    t.afterEach(async () => {
      await app.close();
    });

    const asAdmin = () => actAs(app, { ...fakeAuthenticatedUser('admin'), id: adminId });
    // actAs can't switch users on a started app: each student read gets its own.
    async function myCourses(studentId: string) {
      const studentApp = await buildApp({ services: { pool: db.pool } });
      actAs(studentApp, { ...fakeAuthenticatedUser('student'), id: studentId });
      try {
        return await studentApp.inject({ url: '/api/v1/me/courses' });
      } finally {
        await studentApp.close();
      }
    }

    async function call(method: 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) {
      const res = await app.inject({ method, url: `${ADMIN}${url}`, headers: fromSpa, payload });
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.json();
    }
    const course = async (slug: string, publish = true): Promise<string> => {
      const id = (await call('POST', '/courses', { title: slug, slug })).course.id as string;
      if (publish) await call('POST', `/courses/${id}/publish`);
      return id;
    };
    const student = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'student' })).user.id;
    const enroll = async (studentId: string, courseId: string): Promise<string> =>
      (await call('POST', '/enrollments', { studentId, courseId })).enrollment.id as string;
    const setStatus = (id: string, status: string) =>
      call('PATCH', `/enrollments/${id}`, { status });
    const access = (studentId: string, courseId: string) =>
      canStudentAccessCourse(db.pool, studentId, courseId);
    const denied = (reason: string) => ({ allowed: false, reason });

    await t.test('every admin change takes effect on the next check', async () => {
      const s = await student();
      const c = await course('python');
      assert.deepEqual(await access(s, c), denied('NOT_ENROLLED'));

      const e = await enroll(s, c);
      assert.deepEqual(await access(s, c), { allowed: true });

      // F-502: suspend blocks, reactivate restores; withdrawn and completed block.
      for (const [status, expected] of [
        ['suspended', denied('ENROLLMENT_NOT_ACTIVE')],
        ['active', { allowed: true }],
        ['withdrawn', denied('ENROLLMENT_NOT_ACTIVE')],
        ['completed', denied('ENROLLMENT_NOT_ACTIVE')],
        ['active', { allowed: true }],
      ] as const) {
        await setStatus(e, status);
        assert.deepEqual(await access(s, c), expected, status);
      }

      // F-303: unpublish hides it, publish shows it again; archive hides it for good.
      await call('POST', `/courses/${c}/unpublish`);
      assert.deepEqual(await access(s, c), denied('COURSE_NOT_PUBLISHED'));
      await call('POST', `/courses/${c}/publish`);
      assert.deepEqual(await access(s, c), { allowed: true });

      // F-110: a deactivated student loses access; reactivated, gets it back.
      await call('PATCH', `/users/${s}/status`, { status: 'inactive' });
      assert.deepEqual(await access(s, c), denied('USER_NOT_ACTIVE'));
      await call('PATCH', `/users/${s}/status`, { status: 'active' });
      assert.deepEqual(await access(s, c), { allowed: true });

      await call('POST', `/courses/${c}/archive`);
      assert.deepEqual(await access(s, c), denied('COURSE_NOT_PUBLISHED'));
    });

    await t.test('a draft course is invisible even with an active enrollment', async () => {
      const s = await student();
      const c = await course('draft-course', false);
      await enroll(s, c);
      assert.deepEqual(await access(s, c), denied('COURSE_NOT_PUBLISHED'));
    });

    await t.test('ids alone grant nothing', async () => {
      const s = await student();
      const c = await course('python');
      const other = await student();
      await enroll(other, c);

      assert.deepEqual(await access(s, c), denied('NOT_ENROLLED'), "another student's course");
      assert.deepEqual(await access(s, UNKNOWN), denied('NOT_ENROLLED'));
      assert.deepEqual(await access(UNKNOWN, c), denied('USER_NOT_FOUND'));
      const teacher = (await seedUser(db.pool, { role: 'teacher' })).user.id;
      assert.deepEqual(await access(teacher, c), denied('NOT_A_STUDENT'));
      assert.deepEqual(await access(adminId, c), denied('NOT_A_STUDENT'));

      const archived = (await seedUser(db.pool, { role: 'student', deletedAt: new Date() })).user
        .id;
      assert.deepEqual(await access(archived, c), denied('USER_NOT_FOUND'));
      const pending = (await seedUser(db.pool, { role: 'student', status: 'pending' })).user.id;
      await enroll(pending, c);
      assert.deepEqual(await access(pending, c), denied('USER_NOT_ACTIVE'));

      await db.pool.query('UPDATE enrollments SET deleted_at = now() WHERE student_id = $1', [
        other,
      ]);
      assert.deepEqual(await access(other, c), denied('NOT_ENROLLED'), 'soft-deleted row');
    });

    await t.test('GET /me/courses lists exactly what the check allows', async () => {
      const s = await student();
      const ids: string[] = [];
      // One course per (course status, enrollment status) pair, plus one not enrolled.
      for (const cs of COURSE_STATUSES) {
        for (const es of ENROLLMENT_STATUSES) {
          const c = await course(`c-${cs}-${es}`, false);
          const e = await enroll(s, c);
          if (es !== 'active') await setStatus(e, es);
          if (cs !== 'draft')
            await call('POST', `/courses/${c}/${cs === 'published' ? 'publish' : 'archive'}`);
          ids.push(c);
        }
      }
      ids.push(await course('not-enrolled'));

      const expected: string[] = [];
      for (const c of ids) if ((await access(s, c)).allowed) expected.push(c);
      assert.equal(expected.length, 1, 'only published + active');

      const res = await myCourses(s);
      assert.equal(res.statusCode, 200, res.body);
      const listed = (res.json().courses as StudentCourse[]).map((c) => c.id);
      assert.deepEqual(listed.sort(), expected.sort());
    });

    await t.test('GET /me/courses: shape, primary teacher, own courses only', async () => {
      const s = await student();
      const other = await student();
      const teacher = (await seedUser(db.pool, { role: 'teacher', fullName: 'Meera Sen' })).user.id;
      const python = await course('python');
      const web = await course('web-dev');
      const hidden = await course('hidden');
      await call('PUT', `/courses/${python}/teachers`, { teacherIds: [teacher] });
      await enroll(s, python);
      await enroll(s, web);
      await enroll(other, hidden);

      const res = await myCourses(s);
      assert.equal(res.statusCode, 200, res.body);
      const courses = res.json().courses as StudentCourse[];
      assert.deepEqual(
        courses.map((c) => [c.slug, c.teacherName]),
        [
          ['python', 'Meera Sen'],
          ['web-dev', null],
        ],
      );
      assert.deepEqual(Object.keys(courses[0]!).sort(), [
        'description',
        'enrolledAt',
        'id',
        'slug',
        'teacherName',
        'title',
      ]);

      const empty = await myCourses(await student());
      assert.deepEqual(empty.json(), { courses: [] });
    });
  },
);
