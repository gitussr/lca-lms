import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import { canStudentAccessLesson } from '../enrollment/access.service.js';

/**
 * F-605 against a real database: an enrolled student reads a published
 * lesson; every other case gets the same 404 as an unknown lesson, with the
 * reason only in the log. Role checks are in `lessons.routes.test.ts`.
 */

const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'student opens a lesson (F-605)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let admin: FastifyInstance;

    t.beforeEach(async () => {
      await db.reset();
      admin = await buildApp({ services: { pool: db.pool } });
      const adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
      actAs(admin, { ...fakeAuthenticatedUser('admin'), id: adminId });
    });
    t.afterEach(async () => {
      await admin.close();
    });

    async function ok(method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
      const res = await admin.inject({ method, url: `/api/v1${url}`, headers: fromSpa, payload });
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.statusCode === 204 ? null : res.json();
    }
    /** A published course › Basics › Variables › one published lesson. */
    async function tree(slug: string) {
      const course = (await ok('POST', '/admin/courses', { title: slug, slug })).course
        .id as string;
      await ok('POST', `/admin/courses/${course}/publish`);
      const subject = (await ok('POST', `/courses/${course}/subjects`, { title: 'Basics' })).subject
        .id as string;
      const chapter = (await ok('POST', `/subjects/${subject}/chapters`, { title: 'Variables' }))
        .chapter.id as string;
      const lesson = (
        await ok('POST', `/chapters/${chapter}/lessons`, { title: 'Naming', body: TEXT })
      ).lesson.id as string;
      await ok('PATCH', `/chapters/${chapter}/lessons/${lesson}`, { status: 'published' });
      return { course, subject, chapter, lesson };
    }
    const TEXT = 'Secret text\n\n  <b>not html</b> — नमस्ते';
    const student = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'student' })).user.id;
    const enroll = async (studentId: string, courseId: string): Promise<string> =>
      (await ok('POST', '/admin/enrollments', { studentId, courseId })).enrollment.id as string;

    /** Read as a student: a fresh app, since actAs is fixed per app. */
    async function read(studentId: string, lessonId: string, logs?: string[]) {
      const app = await buildApp({
        ...(logs
          ? { logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } } }
          : {}),
        services: { pool: db.pool },
      });
      actAs(app, { ...fakeAuthenticatedUser('student'), id: studentId });
      try {
        return await app.inject({ url: `/api/v1/me/lessons/${lessonId}` });
      } finally {
        await app.close();
      }
    }

    /** Asserts a 404 that can't be told apart from an unknown lesson's, logged with `reason`. */
    async function denied(studentId: string, lessonId: string, reason: string) {
      const logs: string[] = [];
      const res = await read(studentId, lessonId, logs);
      const unknown = await read(studentId, UNKNOWN);
      assert.equal(res.statusCode, 404, reason);
      const pick = (r: typeof res) => [r.json().error.code, r.json().error.message];
      assert.deepEqual(pick(res), pick(unknown), reason);
      const line = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'access.lesson.denied');
      assert.deepEqual(
        [line?.reason, line?.lessonId, line?.studentId],
        [reason, lessonId, studentId],
      );
    }

    await t.test('an enrolled student reads a published lesson', async () => {
      const python = await tree('python');
      const s = await student();
      await enroll(s, python.course);
      const res = await read(s, python.lesson);
      assert.equal(res.statusCode, 200, res.body);
      // Exact: no status, position or timestamps.
      assert.deepEqual(res.json(), {
        course: { id: python.course, title: 'python' },
        subject: { id: python.subject, title: 'Basics' },
        chapter: { id: python.chapter, title: 'Variables' },
        lesson: { id: python.lesson, title: 'Naming', body: TEXT },
        video: null,
      });
      assert.deepEqual(await canStudentAccessLesson(db.pool, s, python.lesson), { allowed: true });
    });

    await t.test("another course's lesson, and every loss of course access", async () => {
      const python = await tree('python');
      const web = await tree('web');
      const s = await student();
      const e = await enroll(s, python.course);
      await denied(s, web.lesson, 'NOT_ENROLLED');

      for (const status of ['suspended', 'withdrawn', 'completed']) {
        await ok('PATCH', `/admin/enrollments/${e}`, { status });
        await denied(s, python.lesson, 'ENROLLMENT_NOT_ACTIVE');
      }
      await ok('PATCH', `/admin/enrollments/${e}`, { status: 'active' });
      assert.equal((await read(s, python.lesson)).statusCode, 200, 'reactivated');
      await ok('POST', `/admin/courses/${python.course}/unpublish`);
      await denied(s, python.lesson, 'COURSE_NOT_PUBLISHED');
    });

    await t.test('drafts, and lessons deleted at any level', async () => {
      const python = await tree('python');
      const s = await student();
      await enroll(s, python.course);
      const url = `/chapters/${python.chapter}/lessons/${python.lesson}`;
      await ok('PATCH', url, { status: 'draft' });
      await denied(s, python.lesson, 'LESSON_NOT_PUBLISHED');
      await ok('PATCH', url, { status: 'published' });
      assert.equal((await read(s, python.lesson)).statusCode, 200);

      await denied(s, UNKNOWN, 'LESSON_NOT_FOUND');
      // Each on its own tree: the lesson itself, its chapter, its subject.
      await ok('DELETE', url);
      await denied(s, python.lesson, 'LESSON_NOT_FOUND');
      const byChapter = await tree('by-chapter');
      await enroll(s, byChapter.course);
      await ok('DELETE', `/subjects/${byChapter.subject}/chapters/${byChapter.chapter}`);
      await denied(s, byChapter.lesson, 'LESSON_NOT_FOUND');
      const bySubject = await tree('by-subject');
      await enroll(s, bySubject.course);
      await ok('DELETE', `/courses/${bySubject.course}/subjects/${bySubject.subject}`);
      await denied(s, bySubject.lesson, 'LESSON_NOT_FOUND');
    });
  },
);
