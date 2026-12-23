import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { seedUser } from '../../test/seed.js';

/**
 * F-1102 against a real database: totals and recent activity match the seeded
 * rows, archived ones are left out, and only names leave the server.
 */

const reachable = await isServerReachable();

test(
  'admin dashboard (F-1102)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());
    const app = await buildApp({ services: { pool: db.pool } });
    t.after(() => app.close());
    const adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
    actAs(app, { ...fakeAuthenticatedUser('admin'), id: adminId });

    async function dashboard() {
      const res = await app.inject({ url: '/api/v1/admin/dashboard' });
      assert.equal(res.statusCode, 200, res.body);
      return { body: res.json(), raw: res.body };
    }
    const person = async (
      role: 'student' | 'teacher',
      fullName: string,
      rest: Parameters<typeof seedUser>[1] = {},
    ) => (await seedUser(db.pool, { role, fullName, ...rest })).user.id;
    const course = async (slug: string, status = 'published') =>
      (
        await db.pool.query<{ id: string }>(
          `INSERT INTO courses (title, slug, status, created_by, archived_at)
           VALUES ($1, $1, $2, $3, CASE WHEN $2 = 'archived' THEN now() END) RETURNING id`,
          [slug, status, adminId],
        )
      ).rows[0]!.id;
    const enroll = async (studentId: string, courseId: string, status = 'active') =>
      (
        await db.pool.query<{ id: string }>(
          `INSERT INTO enrollments (student_id, course_id, status, enrolled_by)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [studentId, courseId, status, adminId],
        )
      ).rows[0]!.id;

    await t.test('empty: zero counts, no activity (admins are not listed)', async () => {
      assert.deepEqual((await dashboard()).body, {
        counts: { students: 0, teachers: 0, courses: 0, activeEnrollments: 0 },
        recentActivity: [],
      });
    });

    const riya = await person('student', 'Riya Das', {
      email: 'riya@example.test',
      phone: '98765 43210',
    });
    const arun = await person('student', 'Arun Roy', { status: 'inactive' });
    const gone = await person('student', 'Gone Student', { deletedAt: new Date() });
    const meera = await person('teacher', 'Meera Sen', { status: 'pending' });
    await person('teacher', 'Gone Teacher', { deletedAt: new Date() });
    const python = await course('python');
    const draft = await course('draft-course', 'draft');
    const archived = await course('archived-course', 'archived');
    const active = await enroll(riya, python);
    const suspended = await enroll(arun, python, 'suspended');
    await enroll(gone, python);
    await enroll(riya, archived);

    await t.test('counts and activity leave archived rows out; newest first', async () => {
      const { body, raw } = await dashboard();
      assert.deepEqual(body.counts, {
        students: 2,
        teachers: 1,
        courses: 2,
        activeEnrollments: 1,
      });
      const items = body.recentActivity as { id: string; action: string; at: string }[];
      assert.deepEqual(
        items.map((i) => i.id),
        [suspended, active, draft, python, meera, arun, riya],
      );
      assert.ok(items.every((i) => i.action === 'created'));
      assert.deepEqual(
        { ...items[1], at: undefined },
        {
          type: 'enrollment',
          action: 'created',
          id: active,
          name: 'Riya Das',
          course: { id: python, title: 'python' },
          at: undefined,
        },
      );
      assert.doesNotMatch(raw, /example\.test|98765 43210/);
    });

    await t.test('a changed row moves to the top as updated, a phone change included', async () => {
      await db.pool.query(`UPDATE courses SET title = 'Python 2' WHERE id = $1`, [python]);
      await db.pool.query(`UPDATE student_profiles SET phone = '1' WHERE user_id = $1`, [riya]);
      const items = (await dashboard()).body.recentActivity;
      assert.deepEqual(
        items
          .slice(0, 2)
          .map((i: { type: string; action: string; name: string }) => [i.type, i.action, i.name]),
        [
          ['student', 'updated', 'Riya Das'],
          ['course', 'updated', 'Python 2'],
        ],
      );
      assert.equal(items.length, 7, 'one entry per entity');
    });

    await t.test('at most 10 entries', async () => {
      for (let i = 0; i < 5; i++) await person('student', `Extra ${i}`);
      const { body } = await dashboard();
      assert.equal(body.counts.students, 7);
      assert.equal(body.recentActivity.length, 10);
      assert.equal(body.recentActivity[0].name, 'Extra 4');
    });
  },
);
