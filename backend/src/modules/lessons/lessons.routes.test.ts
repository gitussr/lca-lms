import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-603 checks that never reach Postgres: who passes the role check and what
 * input is accepted. The pool fails the test if it is ever used. Course
 * assignment is checked against a real database in
 * `lessons.integration.test.ts`.
 */

const CHAPTER = '00000000-0000-4000-a000-000000000603';
const LESSON = '00000000-0000-4000-a000-000000000604';
const BASE = `/api/v1/chapters/${CHAPTER}/lessons`;
const ONE = `${BASE}/${LESSON}`;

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
  { method: 'POST', url: BASE, payload: { title: 'Naming things' } },
  { method: 'PUT', url: `${BASE}/order`, payload: { lessonIds: [LESSON] } },
  { method: 'GET', url: ONE },
  { method: 'PATCH', url: ONE, payload: { status: 'published' } },
  { method: 'DELETE', url: ONE },
];

test('every lesson endpoint: 401 anonymous, 403 for students', async (t) => {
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

test('lesson writes without the SPA origin are refused', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  for (const endpoint of ENDPOINTS.filter((e) => e.method !== 'GET')) {
    const res = await app.inject(endpoint);
    assert.equal(res.statusCode, 403, `${endpoint.method} ${endpoint.url}`);
    assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
  }
});

test('lesson input is validated before any database work', async (t) => {
  const app = await appAs('teacher');
  t.after(() => app.close());

  const cases: [InjectOptions, string][] = [
    [{ method: 'GET', url: '/api/v1/chapters/nope/lessons' }, 'chapterId'],
    [{ method: 'GET', url: `${BASE}/nope` }, 'lessonId'],
    [{ method: 'POST', url: BASE, payload: { body: 'No title' } }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: '   ' } }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: 'x'.repeat(201) } }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: 'a\u0000b' } }, 'title'],
    [{ method: 'POST', url: BASE, payload: { title: 'A', body: 'x'.repeat(50_001) } }, 'body'],
    [{ method: 'PATCH', url: ONE, payload: { body: 'a\u0000b' } }, 'body'],
    [{ method: 'PATCH', url: ONE, payload: { title: '' } }, 'title'],
    [{ method: 'PATCH', url: ONE, payload: { status: 'archived' } }, 'status'],
    [{ method: 'PATCH', url: ONE, payload: {} }, ''],
    [{ method: 'PATCH', url: ONE, payload: { position: 1 } }, ''],
    [{ method: 'PUT', url: `${BASE}/order`, payload: { lessonIds: ['nope'] } }, 'lessonIds.0'],
    [
      {
        method: 'PUT',
        url: `${BASE}/order`,
        payload: { lessonIds: Array.from({ length: 101 }, () => LESSON) },
      },
      'lessonIds',
    ],
  ];
  for (const [endpoint, path] of cases) {
    const res = await app.inject({ ...endpoint, headers: fromSpa });
    const what = `${endpoint.method} ${endpoint.url} ${path}`;
    assert.equal(res.statusCode, 400, what);
    const fields = res.json().error.details.fields as { path: string }[];
    assert.ok(
      fields.some((f) => f.path === path),
      `${what}: got ${JSON.stringify(fields)}`,
    );
  }
});

test('GET /me/lessons/:lessonId is for students only', async (t) => {
  for (const [role, id, status] of [
    [null, LESSON, 401],
    ['admin', LESSON, 403],
    ['teacher', LESSON, 403],
    ['student', 'nope', 400],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({ url: `/api/v1/me/lessons/${id}` });
    assert.equal(res.statusCode, status, String(role));
  }
});
