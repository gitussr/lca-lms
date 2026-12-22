import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../app.js';
import type { UserRole } from '../../shared/auth-context.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import type { Lesson, LessonDetail, LessonList } from './lessons.service.js';

/**
 * F-603 against a real database: lesson CRUD, draft / published, ordering,
 * and permission resolved back to the owning course through chapter and
 * subject. Role checks and input validation are in `lessons.routes.test.ts`.
 */

const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'lessons (F-603)',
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

    type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    const send = (app: FastifyInstance, method: Method, url: string, payload?: object) =>
      app.inject({ method, url: `/api/v1${url}`, headers: fromSpa, payload });

    async function ok(method: Method, url: string, payload?: object) {
      const res = await send(admin, method, url, payload);
      assert.ok(res.statusCode < 300, `${method} ${url}: ${res.body}`);
      return res.statusCode === 204 ? null : res.json();
    }
    const course = async (slug: string): Promise<string> =>
      (await ok('POST', '/admin/courses', { title: slug, slug })).course.id as string;
    const subject = async (courseId: string, title: string): Promise<string> =>
      (await ok('POST', `/courses/${courseId}/subjects`, { title })).subject.id as string;
    const chapter = async (subjectId: string, title: string): Promise<string> =>
      (await ok('POST', `/subjects/${subjectId}/chapters`, { title })).chapter.id as string;
    /** A course with one subject ("Basics") and one chapter ("Variables"). */
    async function tree(slug: string) {
      const courseId = await course(slug);
      const subjectId = await subject(courseId, 'Basics');
      return { courseId, subjectId, chapterId: await chapter(subjectId, 'Variables') };
    }
    const teacher = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'teacher' })).user.id;
    const assign = (courseId: string, ...teacherIds: string[]) =>
      ok('PUT', `/admin/courses/${courseId}/teachers`, { teacherIds });
    const add = async (chapterId: string, title: string, body?: string): Promise<Lesson> =>
      (await ok('POST', `/chapters/${chapterId}/lessons`, { title, body })).lesson as Lesson;
    const list = async (chapterId: string): Promise<LessonList> =>
      (await ok('GET', `/chapters/${chapterId}/lessons`)) as LessonList;
    const titles = async (chapterId: string) =>
      (await list(chapterId)).items.map((l) => [l.position, l.title]);

    /** One request as another user: a fresh app, since actAs is fixed per app. */
    async function as(
      role: UserRole,
      id: string,
      method: Method,
      url: string,
      payload?: object,
      logs?: string[],
    ): Promise<LightMyRequestResponse> {
      const app = await buildApp({
        ...(logs
          ? { logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } } }
          : {}),
        services: { pool: db.pool },
      });
      actAs(app, { ...fakeAuthenticatedUser(role), id });
      try {
        return await send(app, method, url, payload);
      } finally {
        await app.close();
      }
    }

    await t.test('a new lesson is a draft and goes last; lists carry no bodies', async () => {
      const { courseId, subjectId, chapterId } = await tree('python');
      const text = 'Line one\n\n<b>not html</b> — नमस्ते';
      const first = await add(chapterId, '  Naming things  ', text);
      assert.deepEqual(
        [first.title, first.body, first.status, first.position],
        ['Naming things', text, 'draft', 1],
      );
      assert.equal((await add(chapterId, 'Empty')).body, '', 'the body is optional');
      const res = await ok('POST', `/chapters/${chapterId}/lessons`, {
        title: 'Sneaky',
        status: 'published',
      });
      assert.equal(res.lesson.status, 'draft', 'status is not accepted on create');

      const body = await list(chapterId);
      assert.deepEqual(body.course, { id: courseId, title: 'python', status: 'draft' });
      assert.deepEqual(body.subject, { id: subjectId, title: 'Basics' });
      assert.deepEqual(body.chapter, { id: chapterId, title: 'Variables' });
      assert.deepEqual(
        body.items.map((l) => [l.position, l.title, l.status]),
        [
          [1, 'Naming things', 'draft'],
          [2, 'Empty', 'draft'],
          [3, 'Sneaky', 'draft'],
        ],
      );
      assert.ok(body.items.every((l) => !('body' in l)));

      const one = (await ok('GET', `/chapters/${chapterId}/lessons/${first.id}`)) as LessonDetail;
      assert.deepEqual(one.lesson, first);
      assert.deepEqual(
        [one.course, one.subject, one.chapter],
        [body.course, body.subject, body.chapter],
      );
    });

    await t.test('edit changes only the fields sent; publish and back to draft', async () => {
      const { chapterId } = await tree('python');
      const { id } = await add(chapterId, 'Naming', 'Old text');
      const patch = async (payload: object) => {
        const { lesson } = await ok('PATCH', `/chapters/${chapterId}/lessons/${id}`, payload);
        return [lesson.title, lesson.body, lesson.status];
      };
      assert.deepEqual(await patch({ status: 'published' }), ['Naming', 'Old text', 'published']);
      assert.deepEqual(await patch({ body: 'New text' }), ['Naming', 'New text', 'published']);
      assert.deepEqual(await patch({ title: ' Names ' }), ['Names', 'New text', 'published']);
      assert.deepEqual(await patch({ body: '' }), ['Names', '', 'published'], 'can be emptied');
      assert.deepEqual(await patch({ title: 'N', body: 'B', status: 'draft' }), [
        'N',
        'B',
        'draft',
      ]);
      assert.equal((await list(chapterId)).items[0]!.status, 'draft');
    });

    await t.test('titles are unique per chapter, case-insensitively, among live ones', async () => {
      const { subjectId, chapterId } = await tree('python');
      const other = await chapter(subjectId, 'Types');
      const naming = await add(chapterId, 'Naming');
      await add(chapterId, 'Scope');

      const url = `/chapters/${chapterId}/lessons`;
      const dup = await send(admin, 'POST', url, { title: 'naming ' });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'LESSON_TITLE_TAKEN');
      assert.equal(dup.json().error.details.fields[0].path, 'title');
      const rename = await send(admin, 'PATCH', `${url}/${naming.id}`, { title: 'SCOPE' });
      assert.equal(rename.json().error.code, 'LESSON_TITLE_TAKEN');

      // Another chapter, a change of case on itself, and a deleted title are all fine.
      await add(other, 'Naming');
      await ok('PATCH', `${url}/${naming.id}`, { title: 'NAMING' });
      await ok('DELETE', `${url}/${naming.id}`);
      await add(chapterId, 'Naming');
    });

    await t.test('delete is soft and closes the gap', async () => {
      const { chapterId } = await tree('python');
      await add(chapterId, 'A');
      const b = await add(chapterId, 'B');
      await add(chapterId, 'C');

      const url = `/chapters/${chapterId}/lessons/${b.id}`;
      await ok('DELETE', url);
      assert.deepEqual(await titles(chapterId), [
        [1, 'A'],
        [2, 'C'],
      ]);
      const { rows } = await db.pool.query(
        'SELECT deleted_at IS NOT NULL AS gone FROM lessons WHERE id = $1',
        [b.id],
      );
      assert.equal(rows[0].gone, true, 'the row is kept');
      for (const [method, payload] of [
        ['GET', undefined],
        ['PATCH', { status: 'published' }],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(admin, method, url, payload);
        assert.equal(res.statusCode, 404, `${method} a deleted lesson`);
      }
    });

    await t.test('reorder takes every live lesson exactly once', async () => {
      const { subjectId, chapterId } = await tree('python');
      const [a, b, d] = [
        await add(chapterId, 'A'),
        await add(chapterId, 'B'),
        await add(chapterId, 'D'),
      ];
      const url = `/chapters/${chapterId}/lessons/order`;
      const res = (await ok('PUT', url, { lessonIds: [d.id, a.id, b.id] })) as LessonList;
      const wanted = [
        [1, 'D'],
        [2, 'A'],
        [3, 'B'],
      ];
      assert.deepEqual(
        res.items.map((l) => [l.position, l.title]),
        wanted,
      );

      const elsewhere = await add(await chapter(subjectId, 'Types'), 'X');
      for (const lessonIds of [
        [d.id, a.id], // missing B
        [d.id, a.id, b.id, b.id], // duplicate
        [d.id, a.id, elsewhere.id], // another chapter's lesson
        [d.id, a.id, UNKNOWN],
      ]) {
        const bad = await send(admin, 'PUT', url, { lessonIds });
        assert.equal(bad.statusCode, 400, JSON.stringify(lessonIds));
        assert.equal(bad.json().error.details.fields[0].path, 'lessonIds');
      }
      assert.deepEqual(await titles(chapterId), wanted, 'a refused reorder changes nothing');
    });

    await t.test('a lesson is only reachable through its own chapter', async () => {
      const { subjectId, chapterId } = await tree('python');
      const other = await chapter(subjectId, 'Types');
      const lesson = await add(chapterId, 'Naming');
      for (const [method, payload] of [
        ['GET', undefined],
        ['PATCH', { title: 'Hijacked' }],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(admin, method, `/chapters/${other}/lessons/${lesson.id}`, payload);
        assert.equal(res.statusCode, 404, method);
      }
      assert.deepEqual(await titles(chapterId), [[1, 'Naming']]);
    });

    await t.test('admin: any broken link above is 404; archived course read-only', async () => {
      const gone = async (chapterId: string, why: string) => {
        for (const [method, payload] of [
          ['GET', undefined],
          ['POST', { title: 'New' }],
        ] as const) {
          const res = await send(admin, method, `/chapters/${chapterId}/lessons`, payload);
          assert.equal(res.statusCode, 404, `${method}: ${why}`);
        }
      };
      const { courseId, subjectId, chapterId } = await tree('python');
      const lesson = await add(chapterId, 'Naming', 'Text');
      await gone(UNKNOWN, 'unknown chapter');
      const deletedChapter = await chapter(subjectId, 'Deleted');
      await ok('DELETE', `/subjects/${subjectId}/chapters/${deletedChapter}`);
      await gone(deletedChapter, 'deleted chapter');
      const deletedSubject = await subject(courseId, 'Deleted');
      const orphan = await chapter(deletedSubject, 'Orphan');
      await ok('DELETE', `/courses/${courseId}/subjects/${deletedSubject}`);
      await gone(orphan, 'chapter of a deleted subject');

      await ok('POST', `/admin/courses/${courseId}/archive`);
      const url = `/chapters/${chapterId}/lessons`;
      assert.equal((await ok('GET', `${url}/${lesson.id}`)).lesson.body, 'Text', 'still readable');
      for (const [method, path, payload] of [
        ['POST', url, { title: 'New' }],
        ['PATCH', `${url}/${lesson.id}`, { status: 'published' }],
        ['DELETE', `${url}/${lesson.id}`, undefined],
        ['PUT', `${url}/order`, { lessonIds: [lesson.id] }],
      ] as const) {
        const res = await send(admin, method, path, payload);
        assert.equal(res.statusCode, 409, `${method} ${path}`);
      }
    });

    await t.test('drafts: visible to the assigned teacher, never to a student', async () => {
      const { courseId, chapterId } = await tree('python');
      const draft = await add(chapterId, 'Draft lesson', 'Draft text');
      const meera = await teacher();
      await assign(courseId, meera);
      await ok('POST', `/admin/courses/${courseId}/publish`);
      const studentId = (await seedUser(db.pool, { role: 'student' })).user.id;
      await ok('POST', '/admin/enrollments', { studentId, courseId });

      for (const url of [
        `/chapters/${chapterId}/lessons`,
        `/chapters/${chapterId}/lessons/${draft.id}`,
      ]) {
        const seen = await as('teacher', meera, 'GET', url);
        assert.equal(seen.statusCode, 200);
        assert.ok(seen.body.includes('Draft lesson'));
        const hidden = await as('student', studentId, 'GET', url);
        assert.equal(hidden.statusCode, 403, 'even with an active enrollment');
        assert.ok(!hidden.body.includes('Draft'));
      }
    });

    await t.test('authorization is inherited from course assignment', async () => {
      const mine = await tree('mine');
      const theirs = await tree('theirs');
      const [meera, other] = [await teacher(), await teacher()];
      await assign(mine.courseId, meera);
      await assign(theirs.courseId, other);
      const theirLesson = await add(theirs.chapterId, 'Their lesson', 'Their text');

      // Assigned: the whole lifecycle.
      const url = `/chapters/${mine.chapterId}/lessons`;
      const ids: string[] = [];
      for (const title of ['Naming', 'Scope']) {
        const res = await as('teacher', meera, 'POST', url, { title });
        assert.equal(res.statusCode, 201, res.body);
        ids.push(res.json().lesson.id as string);
      }
      for (const [method, path, payload, status] of [
        ['GET', url, undefined, 200],
        ['GET', `${url}/${ids[0]}`, undefined, 200],
        ['PATCH', `${url}/${ids[0]}`, { status: 'published' }, 200],
        ['PUT', `${url}/order`, { lessonIds: [ids[1], ids[0]] }, 200],
        ['DELETE', `${url}/${ids[1]}`, undefined, 204],
      ] as const) {
        const res = await as('teacher', meera, method, path, payload);
        assert.equal(res.statusCode, status, `${method} ${path}: ${res.body}`);
      }
      assert.deepEqual(await titles(mine.chapterId), [[1, 'Naming']]);

      // Another course's chapter, an unknown one, or a deleted one: 403, logged.
      const deleted = await chapter(mine.subjectId, 'Deleted');
      await ok('DELETE', `/subjects/${mine.subjectId}/chapters/${deleted}`);
      const theirUrl = `/chapters/${theirs.chapterId}/lessons`;
      const logs: string[] = [];
      const attempts = [
        ['GET', theirUrl, undefined],
        ['POST', theirUrl, { title: 'Mine now' }],
        ['PUT', `${theirUrl}/order`, { lessonIds: [theirLesson.id] }],
        ['GET', `${theirUrl}/${theirLesson.id}`, undefined],
        ['PATCH', `${theirUrl}/${theirLesson.id}`, { body: 'Mine' }],
        ['DELETE', `${theirUrl}/${theirLesson.id}`, undefined],
        ['GET', `/chapters/${UNKNOWN}/lessons`, undefined],
        ['GET', `/chapters/${deleted}/lessons`, undefined],
      ] as const;
      for (const [method, path, payload] of attempts) {
        const res = await as('teacher', meera, method, path, payload, logs);
        assert.equal(res.statusCode, 403, `${method} ${path}`);
        assert.equal(res.json().error.code, 'FORBIDDEN');
        assert.ok(!res.body.includes('Their'));
      }
      const denied = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'access.syllabus.denied');
      assert.equal(denied.length, attempts.length, 'each denial is logged');
      const untouched = await ok('GET', `${theirUrl}/${theirLesson.id}`);
      assert.deepEqual(untouched.lesson, theirLesson, 'nothing changed');

      // Someone else's lesson through my own chapter: not found.
      const crossed = await as('teacher', meera, 'GET', `${url}/${theirLesson.id}`);
      assert.equal(crossed.statusCode, 404);

      // Unassigned → access ends on the next request; archived → 403 for teachers.
      await assign(mine.courseId, other);
      assert.equal((await as('teacher', meera, 'GET', url)).statusCode, 403);
      await ok('POST', `/admin/courses/${mine.courseId}/archive`);
      assert.equal((await as('teacher', other, 'GET', url)).statusCode, 403);
    });

    await t.test('changes are logged without title or body', async () => {
      const { courseId, chapterId } = await tree('python');
      const adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
      const logs: string[] = [];
      const url = `/chapters/${chapterId}/lessons`;
      const secret = { title: 'Secret title', body: 'Secret body' };
      const created = await as('admin', adminId, 'POST', url, secret, logs);
      const lessonId = created.json().lesson.id as string;
      const changes = { body: 'Secret edit', status: 'published' };
      await as('admin', adminId, 'PATCH', `${url}/${lessonId}`, changes, logs);

      const lines = logs.map((l) => JSON.parse(l) as Record<string, unknown>);
      const add = lines.find((l) => l.event === 'syllabus.lesson.created');
      assert.deepEqual(
        [add?.actorId, add?.courseId, add?.chapterId, add?.lessonId],
        [adminId, courseId, chapterId, lessonId],
      );
      const edit = lines.find((l) => l.event === 'syllabus.lesson.updated');
      assert.deepEqual([edit?.fields, edit?.status], [['body', 'status'], 'published']);
      assert.ok(!logs.some((l) => l.includes('Secret')), 'no content in the log');
    });
  },
);
