import assert from 'node:assert/strict';
import test from 'node:test';

import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-110 paths that never reach Postgres: who may call the endpoint and what
 * input it accepts. The pool fails the test if anything does reach it. The
 * real state changes are in `account-status.integration.test.ts`.
 */

const TARGET = '00000000-0000-4000-a000-000000000110';
const url = (id: string = TARGET) => `/api/v1/admin/users/${id}/status`;

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

async function appAs(role: 'admin' | 'teacher' | 'student' | null) {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, role ? fakeAuthenticatedUser(role) : null);
  return app;
}

const patch = (app: Awaited<ReturnType<typeof appAs>>, payload: unknown, id?: string) =>
  app.inject({ method: 'PATCH', url: url(id), headers: fromSpa, payload: payload as object });

test('anonymous callers get 401', async (t) => {
  const app = await appAs(null);
  t.after(() => app.close());
  const res = await patch(app, { status: 'inactive' });
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error.code, 'UNAUTHORIZED');
});

test('students and teachers get 403', async (t) => {
  for (const role of ['student', 'teacher'] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await patch(app, { status: 'inactive' });
    assert.equal(res.statusCode, 403, role);
    assert.equal(res.json().error.code, 'FORBIDDEN');
  }
});

test('only active / inactive can be set, and the id must be a UUID', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());

  for (const [payload, id, path, location] of [
    [{ status: 'pending' }, TARGET, 'status', 'body'],
    [{ status: 'deleted' }, TARGET, 'status', 'body'],
    [{}, TARGET, 'status', 'body'],
    [{ status: 'inactive' }, 'not-a-uuid', 'id', 'params'],
  ] as const) {
    const res = await patch(app, payload, id);
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    const { error } = res.json() as {
      error: { code: string; details: { fields: { path: string; location: string }[] } };
    };
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(error.details.fields[0]?.path, path);
    assert.equal(error.details.fields[0]?.location, location);
  }
});

test('PATCH from another origin is refused (F-1302) before anything else', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const res = await app.inject({
    method: 'PATCH',
    url: url(),
    headers: { origin: 'https://evil.example' },
    payload: { status: 'inactive' },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
});
