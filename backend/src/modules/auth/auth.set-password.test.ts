import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { RATE_LIMITS } from '../../shared/rate-limit.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';
import { hashToken } from './set-password.service.js';

/**
 * F-109 checks that never reach Postgres: who may issue a link, what the
 * public endpoint accepts, and that a malformed token is refused without a
 * query. The pool fails the test if it is ever used. Real flows are in
 * `auth.set-password.integration.test.ts`.
 */

const ID = '00000000-0000-4000-a000-000000000109';
const WELL_FORMED = 'A'.repeat(43);

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

async function appAs(role: 'admin' | 'teacher' | 'student' | null): Promise<FastifyInstance> {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, role ? fakeAuthenticatedUser(role) : null);
  return app;
}

const setPassword = (
  app: FastifyInstance,
  payload: object,
  headers: Record<string, string> = fromSpa,
) => app.inject({ method: 'POST', url: '/api/v1/auth/set-password', headers, payload });

test('issuing a link: 401 anonymous, 403 for teachers and students, 400 bad id', async (t) => {
  for (const [role, status] of [
    [null, 401],
    ['teacher', 403],
    ['student', 403],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/users/${ID}/password-link`,
      headers: fromSpa,
    });
    assert.equal(res.statusCode, status, String(role));
  }
  const app = await appAs('admin');
  t.after(() => app.close());
  const bad = await app.inject({
    method: 'POST',
    url: '/api/v1/admin/users/42/password-link',
    headers: fromSpa,
  });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.json().error.details.fields[0].path, 'id');
});

test('set-password validates the body and refuses malformed tokens without a query', async (t) => {
  const app = await appAs(null);
  t.after(() => app.close());

  for (const [payload, path] of [
    [{ newPassword: 'x' }, 'token'],
    [{ token: WELL_FORMED }, 'newPassword'],
    [{ token: '', newPassword: 'x' }, 'token'],
    [{ token: 'x'.repeat(129), newPassword: 'x' }, 'token'],
  ] as const) {
    const res = await setPassword(app, payload);
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().error.details.fields[0].path, path);
  }

  for (const token of ['short', `${WELL_FORMED}=`, `${'A'.repeat(42)}!`]) {
    const res = await setPassword(app, { token, newPassword: 'a long enough password' });
    assert.equal(res.statusCode, 400, token);
    assert.equal(res.json().error.code, 'INVALID_SET_PASSWORD_LINK');
    assert.equal(res.headers['cache-control'], 'no-store');
  }
});

test('set-password is public but not cross-origin', async (t) => {
  const app = await appAs(null);
  t.after(() => app.close());
  const res = await setPassword(
    app,
    { token: 'short', newPassword: 'x' },
    { origin: 'https://evil.example' },
  );
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
});

test('set-password is rate limited per IP', async (t) => {
  const app = await appAs(null);
  t.after(() => app.close());
  for (let i = 0; i < RATE_LIMITS.setPasswordIp.max; i += 1) {
    assert.equal((await setPassword(app, { token: 'short', newPassword: 'x' })).statusCode, 400);
  }
  const over = await setPassword(app, { token: 'short', newPassword: 'x' });
  assert.equal(over.statusCode, 429);
  assert.ok(Number(over.headers['retry-after']) > 0);
});

test('tokens are stored as a SHA-256 hex digest', () => {
  assert.match(hashToken(WELL_FORMED), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken(WELL_FORMED), hashToken(`${'A'.repeat(42)}B`));
});
