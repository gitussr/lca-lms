import assert from 'node:assert/strict';
import test from 'node:test';

import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';

/**
 * F-107 without a database: the guard, the no-store header, the vanished-row
 * case and the response allow-list. Real rows are covered by
 * auth.me.integration.test.ts (runs in CI against Postgres).
 */

const ME = '/api/v1/auth/me';

/** A stand-in pool that answers the one SELECT with the given rows. */
function fakePool(rows: Record<string, unknown>[]): { pool: Pool; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      calls.push(params);
      return { rows };
    },
  } as unknown as Pool;
  return { pool, calls };
}

test('401 without a session, and the database is never touched', async (t) => {
  const { pool, calls } = fakePool([]);
  const app = await buildApp({ services: { pool } });
  actAs(app, null);
  t.after(() => app.close());

  const res = await app.inject({ url: ME });
  assert.equal(res.statusCode, 401);
  assert.equal((res.json() as { error: { code: string } }).error.code, 'UNAUTHORIZED');
  assert.equal(calls.length, 0);
});

test('reads only the caller (by session id), with no-store', async (t) => {
  const caller = fakeAuthenticatedUser('teacher');
  const created = new Date('2026-01-02T03:04:05.000Z');
  const { pool, calls } = fakePool([
    {
      id: caller.id,
      email: 't@example.test',
      full_name: 'Test Teacher',
      role: 'teacher',
      status: 'active',
      created_at: created,
      updated_at: created,
      profile_id: 'p-1',
      profile_phone: '+10000000000',
    },
  ]);
  const app = await buildApp({ services: { pool } });
  actAs(app, caller);
  t.after(() => app.close());

  const res = await app.inject({ url: `${ME}?id=someone-else` });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(calls, [[caller.id]], 'query parameters are ignored');
  assert.deepEqual(res.json(), {
    user: {
      id: caller.id,
      email: 't@example.test',
      fullName: 'Test Teacher',
      role: 'teacher',
      status: 'active',
      createdAt: created.toISOString(),
      updatedAt: created.toISOString(),
    },
    profile: { phone: '+10000000000' },
  });
});

test('a row that vanished after the session check is a 401, not a 404 or 500', async (t) => {
  const { pool } = fakePool([]);
  const app = await buildApp({ services: { pool } });
  actAs(app, fakeAuthenticatedUser('student'));
  t.after(() => app.close());

  const res = await app.inject({ url: ME });
  assert.equal(res.statusCode, 401);
});

test('columns that should never leave the server are dropped even if selected', async (t) => {
  const caller = fakeAuthenticatedUser('admin');
  const now = new Date();
  const { pool } = fakePool([
    {
      id: caller.id,
      email: 'a@example.test',
      full_name: 'Admin',
      role: 'admin',
      status: 'active',
      created_at: now,
      updated_at: now,
      profile_id: null,
      profile_phone: null,
      // Simulates a future query that over-selects.
      password_hash: '$argon2id$v=19$should-never-appear',
      deleted_at: null,
    },
  ]);
  const app = await buildApp({ services: { pool } });
  actAs(app, caller);
  t.after(() => app.close());

  const res = await app.inject({ url: ME });
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /password|argon2|deleted/i);
  assert.equal((res.json() as { profile: unknown }).profile, null, 'admins have no profile');
});
