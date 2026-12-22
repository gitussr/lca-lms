import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';

/**
 * F-1101 against a real database: the dashboard carries only the caller's
 * active enrollments in published courses. The full status matrix is tested
 * on the shared list in `enrollment/access.integration.test.ts`.
 */

const reachable = await isServerReachable();

test(
  'student dashboard (F-1101)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());
    const admin = await buildApp({ services: { pool: db.pool } });
    t.after(() => admin.close());
    const adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
    actAs(admin, { ...fakeAuthenticatedUser('admin'), id: adminId });

    async function ok(method: 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) {
      const res = await admin.inject({
        method,
        url: `/api/v1/admin${url}`,
        headers: fromSpa,
        payload,
      });
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.json();
    }
    const course = async (slug: string, publish = true): Promise<string> => {
      const id = (await ok('POST', '/courses', { title: slug, slug })).course.id as string;
      if (publish) await ok('POST', `/courses/${id}/publish`);
      return id;
    };
    const enroll = async (studentId: string, courseId: string) =>
      (await ok('POST', '/enrollments', { studentId, courseId })).enrollment as {
        id: string;
        enrolledAt: string;
      };
    const student = async () => (await seedUser(db.pool, { role: 'student' })).user.id;
    async function dashboard(studentId: string) {
      const app = await buildApp({ services: { pool: db.pool } });
      actAs(app, { ...fakeAuthenticatedUser('student'), id: studentId });
      try {
        const res = await app.inject({ url: '/api/v1/me/dashboard' });
        assert.equal(res.statusCode, 200, res.body);
        return res.json();
      } finally {
        await app.close();
      }
    }

    const s = await student();
    const other = await student();
    const python = await course('python');
    const teacher = (await seedUser(db.pool, { role: 'teacher', fullName: 'Meera Sen' })).user.id;
    await ok('PUT', `/courses/${python}/teachers`, { teacherIds: [teacher] });
    const enrollment = await enroll(s, python);
    const suspended = await enroll(s, await course('suspended'));
    await ok('PATCH', `/enrollments/${suspended.id}`, { status: 'suspended' });
    await enroll(s, await course('draft', false));
    await enroll(other, await course('someone-elses'));

    assert.deepEqual(await dashboard(s), {
      courses: [
        {
          id: python,
          title: 'python',
          slug: 'python',
          description: null,
          enrolledAt: enrollment.enrolledAt,
          teacherName: 'Meera Sen',
        },
      ],
      continueLearning: null,
      upcomingLiveClasses: [],
    });
    assert.deepEqual(await dashboard(await student()), {
      courses: [],
      continueLearning: null,
      upcomingLiveClasses: [],
    });
  },
);
