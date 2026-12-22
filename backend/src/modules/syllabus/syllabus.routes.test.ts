import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-601 / F-602 checks that never reach Postgres: who passes the role check and what
 * input is accepted. The pool fails the test if it is ever used. Course
 * assignment is checked against a real database in
 * `subjects.integration.test.ts` and `chapters.integration.test.ts`.
 */

const COURSE = '00000000-0000-4000-a000-000000000601';
const SUBJECT = '00000000-0000-4000-a000-000000000602';
const CHAPTER = '00000000-0000-4000-a000-000000000603';
const BASE = `/api/v1/courses/${COURSE}/subjects`;
const CHAPTERS = `/api/v1/subjects/${SUBJECT}/chapters`;

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

async function appAs(role: 'admin' | 'teacher' | 'student' | null): Promise<FastifyInstance> {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, role ? fakeAuthenticatedUser(role) : null);
  return app;
}

const ENDPOINTS: InjectOptions[] = [
  { method: 'GET', url: BASE },
  { method: 'POST', url: BASE, payload: { title: 'Basics' } },
  { method: 'PUT', url: `${BASE}/order`, payload: { subjectIds: [SUBJECT] } },
  { method: 'PATCH', url: `${BASE}/${SUBJECT}`, payload: { title: 'Basics' } },
  { method: 'DELETE', url: `${BASE}/${SUBJECT}` },
  { method: 'GET', url: CHAPTERS },
  { method: 'POST', url: CHAPTERS, payload: { title: 'Variables' } },
  { method: 'PUT', url: `${CHAPTERS}/order`, payload: { chapterIds: [CHAPTER] } },
  { method: 'PATCH', url: `${CHAPTERS}/${CHAPTER}`, payload: { title: 'Variables' } },
  { method: 'DELETE', url: `${CHAPTERS}/${CHAPTER}` },
];

test('every subject and chapter endpoint: 401 anonymous, 403 for students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['student', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    for (const endpoint of ENDPOINTS) {
      const res = await app.inject({ ...endpoint, headers: fromSpa });
      assert.equal(res.statusCode, status, `${role} ${endpoint.method} ${endpoint.url}`);
      assert.equal(res.json().error.code, code);
    }
  }
});

test('writes without the SPA origin are refused', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  for (const endpoint of ENDPOINTS.filter((e) => e.method !== 'GET')) {
    const res = await app.inject(endpoint);
    assert.equal(res.statusCode, 403, `${endpoint.method} ${endpoint.url}`);
    assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
  }
});

test('subject and chapter input is validated before any database work', async (t) => {
  const app = await appAs('teacher');
  t.after(() => app.close());

  const cases: [InjectOptions, string][] = [
    [{ method: 'GET', url: '/api/v1/courses/nope/subjects' }, 'courseId'],
    [{ method: 'POST', url: BASE, payload: {} }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: '   ' } }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: 'x'.repeat(201) } }, 'title'],
    [{ method: 'PATCH', url: `${BASE}/nope`, payload: { title: 'A' } }, 'subjectId'],
    [{ method: 'PUT', url: `${BASE}/order`, payload: { subjectIds: ['nope'] } }, 'subjectIds.0'],
    [
      {
        method: 'PUT',
        url: `${BASE}/order`,
        payload: { subjectIds: Array.from({ length: 101 }, () => SUBJECT) },
      },
      'subjectIds',
    ],
    [{ method: 'GET', url: '/api/v1/subjects/nope/chapters' }, 'subjectId'],
    [{ method: 'POST', url: CHAPTERS, payload: { title: '' } }, 'title'],
    [{ method: 'PATCH', url: `${CHAPTERS}/nope`, payload: { title: 'A' } }, 'chapterId'],
    [
      { method: 'PUT', url: `${CHAPTERS}/order`, payload: { chapterIds: ['nope'] } },
      'chapterIds.0',
    ],
    [
      {
        method: 'PUT',
        url: `${CHAPTERS}/order`,
        payload: { chapterIds: Array.from({ length: 101 }, () => CHAPTER) },
      },
      'chapterIds',
    ],
  ];
  for (const [endpoint, path] of cases) {
    const res = await app.inject({ ...endpoint, headers: fromSpa });
    assert.equal(res.statusCode, 400, `${endpoint.method} ${endpoint.url} ${path}`);
    const fields = res.json().error.details.fields as { path: string }[];
    assert.ok(
      fields.some((f) => f.path === path),
      `${endpoint.method} ${endpoint.url}: wanted ${path}, got ${JSON.stringify(fields)}`,
    );
  }
});

test('GET /me/courses/:courseId/syllabus is for students only', async (t) => {
  const url = `/api/v1/me/courses/${COURSE}/syllabus`;
  for (const [role, status] of [
    [null, 401],
    ['admin', 403],
    ['teacher', 403],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    assert.equal((await app.inject({ url })).statusCode, status, String(role));
  }
  const app = await appAs('student');
  t.after(() => app.close());
  const bad = await app.inject({ url: '/api/v1/me/courses/nope/syllabus' });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.details.fields[0].path, 'courseId');
});
