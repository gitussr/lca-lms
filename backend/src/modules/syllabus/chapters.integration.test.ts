import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import type { Chapter, ChapterList } from './chapters.service.js';

/**
 * F-602 against a real database: chapter CRUD, ordering, and permission
 * resolved back to the owning course through the subject. Role checks and
 * input validation are in `syllabus.routes.test.ts`.
 */

const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'chapters (F-602)',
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
    const teacher = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'teacher' })).user.id;
    const assign = (courseId: string, ...teacherIds: string[]) =>
      ok('PUT', `/admin/courses/${courseId}/teachers`, { teacherIds });
    const add = async (subjectId: string, title: string): Promise<Chapter> =>
      (await ok('POST', `/subjects/${subjectId}/chapters`, { title })).chapter as Chapter;
    const list = async (subjectId: string): Promise<ChapterList> =>
      (await ok('GET', `/subjects/${subjectId}/chapters`)) as ChapterList;
    const titles = async (subjectId: string) =>
      (await list(subjectId)).items.map((c) => [c.position, c.title]);

    /** One request as `teacherId`: a fresh app, since actAs is fixed per app. */
    async function asTeacher(
      teacherId: string,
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
      actAs(app, { ...fakeAuthenticatedUser('teacher'), id: teacherId });
      try {
        return await send(app, method, url, payload);
      } finally {
        await app.close();
      }
    }

    await t.test('admin adds chapters in order, per subject; titles are trimmed', async () => {
      const c = await course('python');
      const basics = await subject(c, 'Basics');
      const loops = await subject(c, 'Loops');
      const first = await add(basics, '  Variables  ');
      assert.deepEqual([first.title, first.position], ['Variables', 1]);
      await add(basics, 'Types');
      await add(loops, 'For loops');

      const body = await list(basics);
      assert.deepEqual(body.course, { id: c, title: 'python', status: 'draft' });
      assert.deepEqual(body.subject, { id: basics, title: 'Basics' });
      assert.deepEqual(await titles(basics), [
        [1, 'Variables'],
        [2, 'Types'],
      ]);
      assert.deepEqual(await titles(loops), [[1, 'For loops']], 'numbered per subject');
    });

    await t.test('titles are unique per subject, case-insensitively, among live ones', async () => {
      const c = await course('python');
      const basics = await subject(c, 'Basics');
      const loops = await subject(c, 'Loops');
      const vars = await add(basics, 'Variables');
      await add(basics, 'Types');

      const dup = await send(admin, 'POST', `/subjects/${basics}/chapters`, {
        title: 'variables ',
      });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'CHAPTER_TITLE_TAKEN');
      assert.equal(dup.json().error.details.fields[0].path, 'title');
      const rename = await send(admin, 'PATCH', `/subjects/${basics}/chapters/${vars.id}`, {
        title: 'TYPES',
      });
      assert.equal(rename.json().error.code, 'CHAPTER_TITLE_TAKEN');

      // Another subject, a change of case on itself, and a deleted title are all fine.
      await add(loops, 'Variables');
      await ok('PATCH', `/subjects/${basics}/chapters/${vars.id}`, { title: 'VARIABLES' });
      await ok('DELETE', `/subjects/${basics}/chapters/${vars.id}`);
      await add(basics, 'Variables');
    });

    await t.test('delete is soft and closes the gap', async () => {
      const c = await course('python');
      const s = await subject(c, 'Basics');
      const a = await add(s, 'A');
      const b = await add(s, 'B');
      await add(s, 'C');

      await ok('DELETE', `/subjects/${s}/chapters/${b.id}`);
      assert.deepEqual(await titles(s), [
        [1, 'A'],
        [2, 'C'],
      ]);
      const { rows } = await db.pool.query(
        'SELECT deleted_at IS NOT NULL AS gone FROM chapters WHERE id = $1',
        [b.id],
      );
      assert.equal(rows[0].gone, true, 'the row is kept');
      for (const [method, payload] of [
        ['DELETE', undefined],
        ['PATCH', { title: 'Again' }],
      ] as const) {
        const res = await send(admin, method, `/subjects/${s}/chapters/${b.id}`, payload);
        assert.equal(res.statusCode, 404, `${method} a deleted chapter`);
      }
      await ok('DELETE', `/subjects/${s}/chapters/${a.id}`);
      assert.deepEqual(await titles(s), [[1, 'C']]);
    });

    await t.test('reorder takes every live chapter exactly once', async () => {
      const c = await course('python');
      const s = await subject(c, 'Basics');
      const [a, b, d] = [await add(s, 'A'), await add(s, 'B'), await add(s, 'D')];

      const res = (await ok('PUT', `/subjects/${s}/chapters/order`, {
        chapterIds: [d.id, a.id, b.id],
      })) as ChapterList;
      assert.deepEqual(
        res.items.map((ch) => [ch.position, ch.title]),
        [
          [1, 'D'],
          [2, 'A'],
          [3, 'B'],
        ],
      );
      assert.equal(res.subject.id, s);
      await add(s, 'E');
      assert.deepEqual((await titles(s)).at(-1), [4, 'E'], 'a new chapter still goes last');

      const elsewhere = await add(await subject(c, 'Loops'), 'X');
      for (const chapterIds of [
        [d.id, a.id, b.id], // missing E
        [d.id, a.id, b.id, b.id], // duplicate
        [d.id, a.id, b.id, elsewhere.id], // another subject's chapter
        [d.id, a.id, b.id, UNKNOWN],
      ]) {
        const bad = await send(admin, 'PUT', `/subjects/${s}/chapters/order`, { chapterIds });
        assert.equal(bad.statusCode, 400, JSON.stringify(chapterIds));
        assert.equal(bad.json().error.details.fields[0].path, 'chapterIds');
      }
      assert.deepEqual(
        (await titles(s)).map(([, title]) => title),
        ['D', 'A', 'B', 'E'],
        'a refused reorder changes nothing',
      );
    });

    await t.test('a chapter is only reachable through its own subject', async () => {
      const c = await course('python');
      const basics = await subject(c, 'Basics');
      const loops = await subject(c, 'Loops');
      const ch = await add(basics, 'Variables');
      for (const [method, payload] of [
        ['PATCH', { title: 'Hijacked' }],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(admin, method, `/subjects/${loops}/chapters/${ch.id}`, payload);
        assert.equal(res.statusCode, 404, method);
      }
      assert.deepEqual(await titles(basics), [[1, 'Variables']]);
    });

    await t.test('admin: unknown or deleted subject 404; archived course read-only', async () => {
      assert.equal((await send(admin, 'GET', `/subjects/${UNKNOWN}/chapters`)).statusCode, 404);
      const c = await course('python');
      const gone = await subject(c, 'Gone');
      await add(gone, 'Orphan');
      await ok('DELETE', `/courses/${c}/subjects/${gone}`);
      for (const [method, payload] of [
        ['GET', undefined],
        ['POST', { title: 'New' }],
      ] as const) {
        const res = await send(admin, method, `/subjects/${gone}/chapters`, payload);
        assert.equal(res.statusCode, 404, `${method} under a deleted subject`);
      }

      const s = await subject(c, 'Basics');
      const ch = await add(s, 'Variables');
      await ok('POST', `/admin/courses/${c}/archive`);
      assert.deepEqual(await titles(s), [[1, 'Variables']], 'still readable');
      for (const [method, url, payload] of [
        ['POST', `/subjects/${s}/chapters`, { title: 'New' }],
        ['PATCH', `/subjects/${s}/chapters/${ch.id}`, { title: 'New' }],
        ['DELETE', `/subjects/${s}/chapters/${ch.id}`, undefined],
        ['PUT', `/subjects/${s}/chapters/order`, { chapterIds: [ch.id] }],
      ] as const) {
        const res = await send(admin, method, url, payload);
        assert.equal(res.statusCode, 409, `${method} ${url}`);
      }
    });

    await t.test('authorization is inherited from course assignment', async () => {
      const mine = await course('mine');
      const theirs = await course('theirs');
      const meera = await teacher();
      const other = await teacher();
      await assign(mine, meera);
      await assign(theirs, other);
      const mySubject = await subject(mine, 'Basics');
      const theirSubject = await subject(theirs, 'Theirs');
      const theirChapter = await add(theirSubject, 'Their chapter');

      // Assigned: the whole lifecycle.
      const created = await asTeacher(meera, 'POST', `/subjects/${mySubject}/chapters`, {
        title: 'Variables',
      });
      assert.equal(created.statusCode, 201, created.body);
      const id = created.json().chapter.id as string;
      const second = await asTeacher(meera, 'POST', `/subjects/${mySubject}/chapters`, {
        title: 'Types',
      });
      const secondId = second.json().chapter.id as string;
      for (const [method, url, payload, status] of [
        ['GET', `/subjects/${mySubject}/chapters`, undefined, 200],
        ['PATCH', `/subjects/${mySubject}/chapters/${id}`, { title: 'Names' }, 200],
        ['PUT', `/subjects/${mySubject}/chapters/order`, { chapterIds: [secondId, id] }, 200],
        ['DELETE', `/subjects/${mySubject}/chapters/${secondId}`, undefined, 204],
      ] as const) {
        const res = await asTeacher(meera, method, url, payload);
        assert.equal(res.statusCode, status, `${method} ${url}: ${res.body}`);
      }
      assert.deepEqual(await titles(mySubject), [[1, 'Names']]);

      // Another course's subject, an unknown subject, or a deleted one: 403, logged.
      const deleted = await subject(mine, 'Deleted');
      await ok('DELETE', `/courses/${mine}/subjects/${deleted}`);
      const logs: string[] = [];
      for (const [method, url, payload] of [
        ['GET', `/subjects/${theirSubject}/chapters`, undefined],
        ['POST', `/subjects/${theirSubject}/chapters`, { title: 'Mine now' }],
        ['PATCH', `/subjects/${theirSubject}/chapters/${theirChapter.id}`, { title: 'Mine' }],
        ['PUT', `/subjects/${theirSubject}/chapters/order`, { chapterIds: [theirChapter.id] }],
        ['DELETE', `/subjects/${theirSubject}/chapters/${theirChapter.id}`, undefined],
        ['GET', `/subjects/${UNKNOWN}/chapters`, undefined],
        ['GET', `/subjects/${deleted}/chapters`, undefined],
      ] as const) {
        const res = await asTeacher(meera, method, url, payload, logs);
        assert.equal(res.statusCode, 403, `${method} ${url}`);
        assert.equal(res.json().error.code, 'FORBIDDEN');
        assert.ok(!res.body.includes('Their'));
      }
      const denied = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'access.syllabus.denied');
      assert.equal(denied.length, 7, 'each denial is logged');
      assert.deepEqual(await titles(theirSubject), [[1, 'Their chapter']], 'nothing changed');

      // Unassigned → access ends on the next request; archived → 403 for teachers.
      await assign(mine, other);
      assert.equal(
        (await asTeacher(meera, 'GET', `/subjects/${mySubject}/chapters`)).statusCode,
        403,
      );
      await ok('POST', `/admin/courses/${mine}/archive`);
      assert.equal(
        (await asTeacher(other, 'GET', `/subjects/${mySubject}/chapters`)).statusCode,
        403,
      );
    });

    await t.test('changes are logged with ids only', async () => {
      const logs: string[] = [];
      const app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } },
        services: { pool: db.pool },
      });
      const adminId = (await seedUser(db.pool, { role: 'admin' })).user.id;
      actAs(app, { ...fakeAuthenticatedUser('admin'), id: adminId });
      t.after(() => app.close());
      const c = await course('python');
      const s = await subject(c, 'Basics');
      const res = await send(app, 'POST', `/subjects/${s}/chapters`, { title: 'Secret title' });
      assert.equal(res.statusCode, 201);
      const line = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'syllabus.chapter.created');
      assert.deepEqual(
        [line?.actorId, line?.courseId, line?.subjectId, line?.chapterId],
        [adminId, c, s, res.json().chapter.id],
      );
      assert.ok(!logs.some((l) => l.includes('Secret title')), 'no titles in the log');
    });
  },
);
