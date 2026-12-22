import assert from 'node:assert/strict';
import test from 'node:test';

import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';

/** Role checks that never reach Postgres: the pool fails the test if it is ever used. */
const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

test('GET /me/dashboard: 401 anonymous, 403 for admins and teachers', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['admin', 403, 'FORBIDDEN'],
    ['teacher', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await buildApp({ services: { pool: untouchablePool } });
    actAs(app, role ? fakeAuthenticatedUser(role) : null);
    t.after(() => app.close());
    const res = await app.inject({ url: '/api/v1/me/dashboard' });
    assert.equal(res.statusCode, status, String(role));
    assert.equal(res.json().error.code, code);
  }
});

test('GET /admin/dashboard: 401 anonymous, 403 for teachers and students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['teacher', 403, 'FORBIDDEN'],
    ['student', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await buildApp({ services: { pool: untouchablePool } });
    actAs(app, role ? fakeAuthenticatedUser(role) : null);
    t.after(() => app.close());
    const res = await app.inject({ url: '/api/v1/admin/dashboard' });
    assert.equal(res.statusCode, status, String(role));
    assert.equal(res.json().error.code, code);
  }
});

test('GET /teacher/dashboard: 401 anonymous, 403 for admins and students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['admin', 403, 'FORBIDDEN'],
    ['student', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await buildApp({ services: { pool: untouchablePool } });
    actAs(app, role ? fakeAuthenticatedUser(role) : null);
    t.after(() => app.close());
    const res = await app.inject({ url: '/api/v1/teacher/dashboard' });
    assert.equal(res.statusCode, status, String(role));
    assert.equal(res.json().error.code, code);
  }
});
