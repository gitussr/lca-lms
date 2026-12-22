import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { seedUser } from '../../test/seed.js';

/**
 * F-1103 against a real database: a teacher gets only the courses they are
 * assigned to, each with its number of active students.
 */

const reachable = await isServerReachable();

test(
  'teacher dashboard (F-1103)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());
    const person = async (
      role: 'admin' | 'teacher' | 'student',
      rest: Parameters<typeof seedUser>[1] = {},
    ) => (await seedUser(db.pool, { role, ...rest })).user.id;
    const adminId = await person('admin');
    const course = async (slug: string, status = 'published') =>
      (
        await db.pool.query<{ id: string }>(
          `INSERT INTO courses (title, slug, status, created_by, archived_at)
           VALUES ($1, $1, $2, $3, CASE WHEN $2 = 'archived' THEN now() END) RETURNING id`,
          [slug, status, adminId],
        )
      ).rows[0]!.id;
    const assign = (teacherId: string, courseId: string, primary = true) =>
      db.pool.query(
        `INSERT INTO course_teacher (course_id, teacher_id, is_primary, assigned_by)
         VALUES ($1, $2, $3, $4)`,
        [courseId, teacherId, primary, adminId],
      );
    const enroll = (studentId: string, courseId: string, status = 'active') =>
      db.pool.query(
        `INSERT INTO enrollments (student_id, course_id, status, enrolled_by)
         VALUES ($1, $2, $3, $4)`,
        [studentId, courseId, status, adminId],
      );
    async function dashboard(teacherId: string) {
      const app = await buildApp({ services: { pool: db.pool } });
      actAs(app, { ...fakeAuthenticatedUser('teacher'), id: teacherId });
      try {
        const res = await app.inject({ url: '/api/v1/teacher/dashboard' });
        assert.equal(res.statusCode, 200, res.body);
        return res.json();
      } finally {
        await app.close();
      }
    }

    const [meera, other, unassigned] = [
      await person('teacher'),
      await person('teacher'),
      await person('teacher'),
    ];
    const python = await course('python');
    const draft = await course('a-draft', 'draft');
    const theirs = await course('someone-elses');
    const archived = await course('archived-course', 'archived');
    await assign(meera, python);
    await assign(other, python, false);
    await assign(meera, draft, false);
    await assign(meera, archived);
    await assign(other, theirs);

    const [s1, s2] = [await person('student'), await person('student')];
    await enroll(s1, python);
    await enroll(s2, python);
    await enroll(s1, theirs);
    for (const status of ['suspended', 'completed', 'withdrawn']) {
      await enroll(await person('student'), python, status);
    }
    await enroll(await person('student', { deletedAt: new Date() }), python);

    assert.deepEqual(await dashboard(meera), {
      courses: [
        {
          id: draft,
          title: 'a-draft',
          slug: 'a-draft',
          status: 'draft',
          isPrimary: false,
          activeStudents: 0,
        },
        {
          id: python,
          title: 'python',
          slug: 'python',
          status: 'published',
          isPrimary: true,
          activeStudents: 2,
        },
      ],
      upcomingLiveClasses: [],
      progressSnapshot: null,
    });
    assert.deepEqual(
      (await dashboard(other)).courses.map((c: { id: string; activeStudents: number }) => [
        c.id,
        c.activeStudents,
      ]),
      [
        [python, 2],
        [theirs, 1],
      ],
    );
    assert.deepEqual(await dashboard(unassigned), {
      courses: [],
      upcomingLiveClasses: [],
      progressSnapshot: null,
    });
  },
);
