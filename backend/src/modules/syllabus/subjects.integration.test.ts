import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import type { Subject, SubjectList } from './subjects.service.js';

/**
 * F-601 against a real database: subject CRUD, ordering, and who may touch a
 * course's syllabus. Role checks and input validation are in
 * `syllabus.routes.test.ts`.
 */

const UNKNOWN = '00000000-0000-4000-a000-000000000999';

const reachable = await isServerReachable();

test(
  'subjects (F-601)',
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
    const teacher = async (): Promise<string> =>
      (await seedUser(db.pool, { role: 'teacher' })).user.id;
    const assign = (courseId: string, ...teacherIds: string[]) =>
      ok('PUT', `/admin/courses/${courseId}/teachers`, { teacherIds });
    const add = async (courseId: string, title: string): Promise<Subject> =>
      (await ok('POST', `/courses/${courseId}/subjects`, { title })).subject as Subject;
    const list = async (courseId: string): Promise<SubjectList> =>
      (await ok('GET', `/courses/${courseId}/subjects`)) as SubjectList;
    const titles = async (courseId: string) =>
      (await list(courseId)).items.map((s) => [s.position, s.title]);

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

    await t.test('admin adds subjects in order; titles are trimmed', async () => {
      const c = await course('python');
      const first = await add(c, '  Basics  ');
      assert.deepEqual([first.title, first.position], ['Basics', 1]);
      await add(c, 'Loops');
      await add(c, 'Functions');
      const body = await list(c);
      assert.deepEqual(body.course, { id: c, title: 'python', status: 'draft' });
      assert.deepEqual(await titles(c), [
        [1, 'Basics'],
        [2, 'Loops'],
        [3, 'Functions'],
      ]);
      assert.deepEqual(await titles(await course('empty')), []);
    });

    await t.test('titles are unique per course, case-insensitively, among live ones', async () => {
      const c = await course('python');
      const other = await course('web');
      const basics = await add(c, 'Basics');
      await add(c, 'Loops');

      const dup = await send(admin, 'POST', `/courses/${c}/subjects`, { title: 'BASICS ' });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'SUBJECT_TITLE_TAKEN');
      assert.equal(dup.json().error.details.fields[0].path, 'title');

      const rename = await send(admin, 'PATCH', `/courses/${c}/subjects/${basics.id}`, {
        title: 'loops',
      });
      assert.equal(rename.json().error.code, 'SUBJECT_TITLE_TAKEN');

      // Another course, a change of case on itself, and a deleted title are all fine.
      await add(other, 'Basics');
      const recased = await ok('PATCH', `/courses/${c}/subjects/${basics.id}`, {
        title: 'BASICS',
      });
      assert.equal(recased.subject.title, 'BASICS');
      await ok('DELETE', `/courses/${c}/subjects/${basics.id}`);
      await add(c, 'Basics');
    });

    await t.test('delete is soft and closes the gap', async () => {
      const c = await course('python');
      const a = await add(c, 'A');
      const b = await add(c, 'B');
      await add(c, 'C');

      await ok('DELETE', `/courses/${c}/subjects/${b.id}`);
      assert.deepEqual(await titles(c), [
        [1, 'A'],
        [2, 'C'],
      ]);
      const { rows } = await db.pool.query(
        'SELECT deleted_at IS NOT NULL AS gone FROM subjects WHERE id = $1',
        [b.id],
      );
      assert.equal(rows[0].gone, true, 'the row is kept');

      for (const [method, payload] of [
        ['DELETE', undefined],
        ['PATCH', { title: 'Again' }],
      ] as const) {
        const res = await send(admin, method, `/courses/${c}/subjects/${b.id}`, payload);
        assert.equal(res.statusCode, 404, `${method} a deleted subject`);
      }
      await ok('DELETE', `/courses/${c}/subjects/${a.id}`);
      assert.deepEqual(await titles(c), [[1, 'C']]);
    });

    await t.test('reorder takes every live subject exactly once', async () => {
      const c = await course('python');
      const [a, b, d] = [await add(c, 'A'), await add(c, 'B'), await add(c, 'D')];

      const res = await ok('PUT', `/courses/${c}/subjects/order`, {
        subjectIds: [d.id, a.id, b.id],
      });
      assert.deepEqual(
        (res as SubjectList).items.map((s) => [s.position, s.title]),
        [
          [1, 'D'],
          [2, 'A'],
          [3, 'B'],
        ],
      );
      // Stable: a new subject still goes last.
      await add(c, 'E');
      assert.deepEqual((await titles(c)).at(-1), [4, 'E']);

      const other = await add(await course('web'), 'X');
      for (const subjectIds of [
        [d.id, a.id, b.id], // missing E
        [d.id, a.id, b.id, b.id], // duplicate
        [d.id, a.id, b.id, other.id], // another course's subject
        [d.id, a.id, b.id, UNKNOWN],
      ]) {
        const bad = await send(admin, 'PUT', `/courses/${c}/subjects/order`, { subjectIds });
        assert.equal(bad.statusCode, 400, JSON.stringify(subjectIds));
        assert.equal(bad.json().error.details.fields[0].path, 'subjectIds');
      }
      assert.deepEqual(
        (await titles(c)).map(([, title]) => title),
        ['D', 'A', 'B', 'E'],
        'a refused reorder changes nothing',
      );
    });

    await t.test('a subject is only reachable through its own course', async () => {
      const c = await course('python');
      const web = await course('web');
      const s = await add(c, 'Basics');
      for (const [method, payload] of [
        ['PATCH', { title: 'Hijacked' }],
        ['DELETE', undefined],
      ] as const) {
        const res = await send(admin, method, `/courses/${web}/subjects/${s.id}`, payload);
        assert.equal(res.statusCode, 404, method);
      }
      assert.deepEqual(await titles(c), [[1, 'Basics']]);
    });

    await t.test('admin: unknown course 404; archived course read-only', async () => {
      assert.equal((await send(admin, 'GET', `/courses/${UNKNOWN}/subjects`)).statusCode, 404);
      assert.equal(
        (await send(admin, 'POST', `/courses/${UNKNOWN}/subjects`, { title: 'A' })).statusCode,
        404,
      );

      const c = await course('python');
      const s = await add(c, 'Basics');
      await ok('POST', `/admin/courses/${c}/archive`);
      assert.deepEqual(await titles(c), [[1, 'Basics']], 'still readable');
      for (const [method, url, payload] of [
        ['POST', `/courses/${c}/subjects`, { title: 'New' }],
        ['PATCH', `/courses/${c}/subjects/${s.id}`, { title: 'New' }],
        ['DELETE', `/courses/${c}/subjects/${s.id}`, undefined],
        ['PUT', `/courses/${c}/subjects/order`, { subjectIds: [s.id] }],
      ] as const) {
        const res = await send(admin, method, url, payload);
        assert.equal(res.statusCode, 409, `${method} ${url}`);
      }
    });

    await t.test('assigned teachers can edit; anyone else gets 403', async () => {
      const mine = await course('mine');
      const theirs = await course('theirs');
      const meera = await teacher();
      const co = await teacher();
      const other = await teacher();
      await assign(mine, meera, co);
      await assign(theirs, other);
      const theirSubject = await add(theirs, 'Theirs');

      // Assigned (primary or not): the whole lifecycle.
      const created = await asTeacher(meera, 'POST', `/courses/${mine}/subjects`, {
        title: 'Basics',
      });
      assert.equal(created.statusCode, 201, created.body);
      const id = created.json().subject.id as string;
      const second = await asTeacher(co, 'POST', `/courses/${mine}/subjects`, { title: 'Loops' });
      assert.equal(second.statusCode, 201);
      const secondId = second.json().subject.id as string;
      for (const [method, url, payload, status] of [
        ['GET', `/courses/${mine}/subjects`, undefined, 200],
        ['PATCH', `/courses/${mine}/subjects/${id}`, { title: 'Intro' }, 200],
        ['PUT', `/courses/${mine}/subjects/order`, { subjectIds: [secondId, id] }, 200],
        ['DELETE', `/courses/${mine}/subjects/${secondId}`, undefined, 204],
      ] as const) {
        const res = await asTeacher(co, method, url, payload);
        assert.equal(res.statusCode, status, `${method} ${url}: ${res.body}`);
      }
      assert.deepEqual(await titles(mine), [[1, 'Intro']]);

      // Not assigned, or no such course: 403 for every endpoint, each logged.
      const logs: string[] = [];
      for (const [method, url, payload] of [
        ['GET', `/courses/${theirs}/subjects`, undefined],
        ['POST', `/courses/${theirs}/subjects`, { title: 'Mine now' }],
        ['PATCH', `/courses/${theirs}/subjects/${theirSubject.id}`, { title: 'Mine now' }],
        ['PUT', `/courses/${theirs}/subjects/order`, { subjectIds: [theirSubject.id] }],
        ['DELETE', `/courses/${theirs}/subjects/${theirSubject.id}`, undefined],
        ['GET', `/courses/${UNKNOWN}/subjects`, undefined],
      ] as const) {
        const res = await asTeacher(meera, method, url, payload, logs);
        assert.equal(res.statusCode, 403, `${method} ${url}`);
        assert.equal(res.json().error.code, 'FORBIDDEN');
        assert.ok(!res.body.includes('Theirs'));
      }
      const denied = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => l.event === 'access.syllabus.denied');
      assert.equal(denied.length, 6, 'each denial is logged');
      assert.deepEqual(await titles(theirs), [[1, 'Theirs']], 'nothing changed');

      // Unassigned → access ends on the next request; archived → 403 for teachers.
      await assign(mine, co);
      assert.equal((await asTeacher(meera, 'GET', `/courses/${mine}/subjects`)).statusCode, 403);
      await ok('POST', `/admin/courses/${mine}/archive`);
      assert.equal((await asTeacher(co, 'GET', `/courses/${mine}/subjects`)).statusCode, 403);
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
      const res = await send(app, 'POST', `/courses/${c}/subjects`, { title: 'Secret title' });
      assert.equal(res.statusCode, 201);
      const line = logs
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'syllabus.subject.created');
      assert.deepEqual(
        [line?.actorId, line?.courseId, line?.subjectId],
        [adminId, c, res.json().subject.id],
      );
      assert.ok(!logs.some((l) => l.includes('Secret title')), 'no titles in the log');
    });
  },
);
