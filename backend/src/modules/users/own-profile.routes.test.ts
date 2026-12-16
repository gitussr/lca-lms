import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-203 checks that never reach Postgres: who may call `/me/profile` and what
 * an edit may contain. The pool fails the test if it is ever used. Real reads
 * and writes are in `own-profile.integration.test.ts`.
 */

const URL = '/api/v1/me/profile';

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
  { method: 'GET', url: URL },
  { method: 'PATCH', url: URL, payload: { fullName: 'A' } },
];

test('401 anonymous; 403 for admins (no profile, F-204: no back door)', async (t) => {
  for (const [role, status] of [
    [null, 401],
    ['admin', 403],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    for (const endpoint of ENDPOINTS) {
      const res = await app.inject({ ...endpoint, headers: fromSpa });
      assert.equal(res.statusCode, status, `${role} ${endpoint.method}`);
    }
  }
});

for (const role of ['student', 'teacher'] as const) {
  test(`${role}: an edit must name an allowed field, with a valid value`, async (t) => {
    const app = await appAs(role);
    t.after(() => app.close());
    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: URL, headers: fromSpa, payload });

    for (const payload of [
      {},
      // Only non-editable fields: stripped, leaving nothing to change.
      { email: 'new@example.test' },
      { role: 'admin', status: 'active' },
      { fullName: '   ' },
      { fullName: 'x'.repeat(201) },
      { phone: 'call me' },
    ]) {
      const res = await patch(payload);
      assert.equal(res.statusCode, 400, JSON.stringify(payload));
      assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    }
  });
}

test('there is no way to name another user', async (t) => {
  const app = await appAs('student');
  t.after(() => app.close());
  const res = await app.inject({ url: `${URL}/00000000-0000-4000-a000-000000000203` });
  assert.equal(res.statusCode, 404);
});

test('a cross-origin edit is refused', async (t) => {
  const app = await appAs('student');
  t.after(() => app.close());
  const res = await app.inject({
    method: 'PATCH',
    url: URL,
    headers: { origin: 'https://evil.example' },
    payload: { fullName: 'A' },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
});
