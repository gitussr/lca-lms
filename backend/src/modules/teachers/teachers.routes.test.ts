import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-202 checks that never reach Postgres: who may call each endpoint and what
 * input is accepted. The validation rules are the ones F-201 tests in depth
 * (shared schemas); these confirm the teacher routes carry them. The pool
 * fails the test if it is ever used. Real reads and writes are in
 * `teachers.integration.test.ts`.
 */

const ID = '00000000-0000-4000-a000-000000000202';
const BASE = '/api/v1/admin/teachers';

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
  { method: 'POST', url: BASE, payload: { fullName: 'A', email: 'a@b.test' } },
  { method: 'GET', url: BASE },
  { method: 'GET', url: `${BASE}/${ID}` },
  { method: 'PATCH', url: `${BASE}/${ID}`, payload: { fullName: 'B' } },
  { method: 'POST', url: `${BASE}/${ID}/archive` },
];

test('every endpoint: 401 anonymous, 403 for teachers and students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['teacher', 403, 'FORBIDDEN'],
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

test('a cross-origin write is refused before anything else', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: BASE,
    headers: { origin: 'https://evil.example' },
    payload: { fullName: 'A', email: 'a@b.test' },
  });
  assert.equal(res.statusCode, 403);
});

test('create, edit, list and view validate their input', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());

  const badCreate = await app.inject({
    method: 'POST',
    url: BASE,
    headers: fromSpa,
    payload: { fullName: 'Meera', email: 'not-an-email' },
  });
  assert.equal(badCreate.statusCode, 400);
  assert.equal(badCreate.json().error.details.fields[0].path, 'email');

  const emptyEdit = await app.inject({
    method: 'PATCH',
    url: `${BASE}/${ID}`,
    headers: fromSpa,
    payload: {},
  });
  assert.equal(emptyEdit.statusCode, 400);

  const badPage = await app.inject({ url: `${BASE}?pageSize=101` });
  assert.equal(badPage.statusCode, 400);
  assert.equal(badPage.json().error.details.fields[0].location, 'querystring');

  const badId = await app.inject({ url: `${BASE}/42` });
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.details.fields[0].path, 'id');
});
