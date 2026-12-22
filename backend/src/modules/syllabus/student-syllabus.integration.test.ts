import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';

/**
 * F-604 against a real database: an enrolled student sees the published tree
 * in order and nothing else; everyone the F-504 check denies gets the same
 * 404 as for an unknown course. Role checks are in `syllabus.routes.test.ts`.
 */

const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'student syllabus (F-604)',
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

    async function ok(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
      const res = await admin.inject({ method, url: `/api/v1${url}`, headers: fromSpa, payload });
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.statusCode === 204 ? null : res.json();
    }
    const course = async (slug: string): Promise<string> => {
      const id = (await ok('POST', '/admin/courses', { title: slug, slug })).course.id as string;
      await ok('POST', `/admin/courses/${id}/publish`);
      return id;
    };
    const subject = async (courseId: string, title: string): Promise<string> =>
      (await ok('POST', `/courses/${courseId}/subjects`, { title })).subject.id as string;
    const chapter = async (subjectId: string, title: string): Promise<string> =>
      (await ok('POST', `/subjects/${subjectId}/chapters`, { title })).chapter.id as string;
    async function lesson(chapterId: string, title: string, publish = true): Promise<string> {
      const url = `/chapters/${chapterId}/lessons`;
      const id = (await ok('POST', url, { title, body: `Body of ${title}` })).lesson.id as string;
      if (publish) await ok('PATCH', `${url}/${id}`, { status: 'published' });
      return id;
    }
    const student = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'student' })).user.id;
    const enroll = async (studentId: string, courseId: string): Promise<string> =>
      (await ok('POST', '/admin/enrollments', { studentId, courseId })).enrollment.id as string;

    /** Read as a student: a fresh app, since actAs is fixed per app. */
    async function read(studentId: string, courseId: string, logs?: string[]) {
      const app = await buildApp({
        ...(logs
          ? { logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } } }
          : {}),
        services: { pool: db.pool },
      });
      actAs(app, { ...fakeAuthenticatedUser('student'), id: studentId });
      try {
        return await app.inject({ url: `/api/v1/me/courses/${courseId}/syllabus` });
      } finally {
        await app.close();
      }
    }

    await t.test('the published tree, nested and in order, titles only', async () => {
      const c = await course('python');
      const loops = await subject(c, 'Loops');
      const basics = await subject(c, 'Basics');
      await ok('PUT', `/courses/${c}/subjects/order`, { subjectIds: [basics, loops] });
      const types = await chapter(basics, 'Types');
      const vars = await chapter(basics, 'Variables');
      await ok('PUT', `/subjects/${basics}/chapters/order`, { chapterIds: [vars, types] });
      const scope = await lesson(vars, 'Scope');
      const naming = await lesson(vars, 'Naming');
      await ok('PUT', `/chapters/${vars}/lessons/order`, { lessonIds: [naming, scope] });
      const numbers = await lesson(types, 'Numbers');
      const forLoops = await chapter(loops, 'For loops');
      const range = await lesson(forLoops, 'Range');
      const other = await course('other');
      await lesson(await chapter(await subject(other, 'Elsewhere'), 'Elsewhere'), 'Elsewhere');

      const s = await student();
      await enroll(s, c);
      const res = await read(s, c);
      assert.equal(res.statusCode, 200, res.body);
      // Exact: no body, status, position or timestamps.
      assert.deepEqual(res.json(), {
        course: { id: c, title: 'python' },
        subjects: [
          {
            id: basics,
            title: 'Basics',
            chapters: [
              {
                id: vars,
                title: 'Variables',
                lessons: [
                  { id: naming, title: 'Naming' },
                  { id: scope, title: 'Scope' },
                ],
              },
              { id: types, title: 'Types', lessons: [{ id: numbers, title: 'Numbers' }] },
            ],
          },
          {
            id: loops,
            title: 'Loops',
            chapters: [
              { id: forLoops, title: 'For loops', lessons: [{ id: range, title: 'Range' }] },
            ],
          },
        ],
      });
    });

    await t.test('drafts, deleted items and branches without a published lesson', async () => {
      const c = await course('python');
      const s = await student();
      await enroll(s, c);
      const basics = await subject(c, 'Basics');
      const vars = await chapter(basics, 'Variables');
      const visible = await lesson(vars, 'Visible');
      const draft = await lesson(vars, 'Hidden draft', false);
      const goneLesson = await lesson(vars, 'Hidden lesson');
      await ok('DELETE', `/chapters/${vars}/lessons/${goneLesson}`);
      const goneChapter = await chapter(basics, 'Hidden chapter');
      await lesson(goneChapter, 'Hidden by chapter');
      await ok('DELETE', `/subjects/${basics}/chapters/${goneChapter}`);
      const goneSubject = await subject(c, 'Hidden subject');
      await lesson(await chapter(goneSubject, 'Hidden too'), 'Hidden by subject');
      await ok('DELETE', `/courses/${c}/subjects/${goneSubject}`);
      await chapter(basics, 'Hidden empty chapter');
      await lesson(
        await chapter(await subject(c, 'Hidden plans'), 'Hidden ideas'),
        'Hidden',
        false,
      );

      const res = await read(s, c);
      assert.ok(!res.body.includes('Hidden'), res.body);

      assert.deepEqual(res.json().subjects, [
        {
          id: basics,
          title: 'Basics',
          chapters: [
            { id: vars, title: 'Variables', lessons: [{ id: visible, title: 'Visible' }] },
          ],
        },
      ]);

      // Publishing and unpublishing take effect on the next read.
      await ok('PATCH', `/chapters/${vars}/lessons/${draft}`, { status: 'published' });
      assert.ok((await read(s, c)).body.includes('Hidden draft'));
      for (const id of [draft, visible]) {
        await ok('PATCH', `/chapters/${vars}/lessons/${id}`, { status: 'draft' });
      }
      const empty = await read(s, c);
      assert.equal(empty.statusCode, 200);
      assert.deepEqual(empty.json(), { course: { id: c, title: 'python' }, subjects: [] });
    });

    await t.test('no access: the same 404 as an unknown course; the reason is logged', async () => {
      const c = await course('python');
      await lesson(await chapter(await subject(c, 'Basics'), 'Variables'), 'Naming');
      const s = await student();
      const logs: string[] = [];
      const unknown = await read(s, UNKNOWN);
      assert.equal(unknown.statusCode, 404);

      const denied = async (why: string) => {
        const res = await read(s, c, logs);
        assert.equal(res.statusCode, 404, why);
        const { code, message } = res.json().error;
        const expected = unknown.json().error;
        assert.deepEqual([code, message], [expected.code, expected.message], why);
      };
      await denied('not enrolled');
      const e = await enroll(s, c);
      assert.equal((await read(s, c)).statusCode, 200);
      for (const status of ['suspended', 'withdrawn', 'completed']) {
        await ok('PATCH', `/admin/enrollments/${e}`, { status });
        await denied(status);
      }
      await ok('PATCH', `/admin/enrollments/${e}`, { status: 'active' });
      assert.equal((await read(s, c)).statusCode, 200, 'reactivated');
      await ok('POST', `/admin/courses/${c}/unpublish`);
      await denied('unpublished');

      const reasons = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'access.course.denied')
        .map((l) => l.reason);
      assert.deepEqual(reasons, [
        'NOT_ENROLLED',
        'ENROLLMENT_NOT_ACTIVE',
        'ENROLLMENT_NOT_ACTIVE',
        'ENROLLMENT_NOT_ACTIVE',
        'COURSE_NOT_PUBLISHED',
      ]);
    });
  },
);
