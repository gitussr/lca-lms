import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';
import { fromSpa } from '../../test/http.js';
import type { FieldError } from '../../shared/errors.js';

/**
 * F-108 without a database: the real session middleware and route run against
 * an in-memory session store and a small fake pool that models the `users`
 * row. The same flows against real Postgres are in
 * auth.change-password.integration.test.ts (CI).
 */

const URL = '/api/v1/auth/change-password';
const COOKIE = '__Host-lca_sid';
const CURRENT = 'current horse battery staple';
const NEW = 'a brand new passphrase 2026';

interface UserState {
  id: string;
  email: string;
  full_name: string;
  role: 'student';
  status: 'active';
  deleted_at: null;
  password_hash: string;
  password_changed_at: Date | null;
  sessions_revoked_at: null;
}

interface Harness {
  app: FastifyInstance;
  sessions: MemorySessionStore;
  user: UserState;
  sid: string;
  updates: () => number;
  logs: () => string;
  change: (body: unknown, sid?: string) => Promise<LightMyRequestResponse>;
}

/** Hashed once: argon2 is deliberately slow. */
const currentHash = hashPassword(CURRENT);

async function harness(options: { raceLost?: boolean } = {}): Promise<Harness> {
  const user: UserState = {
    id: '00000000-0000-4000-a000-000000000108',
    email: 'asha.roy@example.test',
    full_name: 'Asha Roy',
    role: 'student',
    status: 'active',
    deleted_at: null,
    password_hash: await currentHash,
    password_changed_at: null,
    sessions_revoked_at: null,
  };
  let updateCount = 0;
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      if (sql.trimStart().startsWith('UPDATE users')) {
        updateCount += 1;
        if (options.raceLost || params[3] !== user.password_hash) return { rowCount: 0, rows: [] };
        user.password_hash = params[0] as string;
        user.password_changed_at = params[1] as Date;
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [{ ...user }] };
    },
  } as unknown as Pool;

  let tick = Date.parse('2026-12-08T10:00:00.000Z');
  const clock = () => new Date((tick += 1000)); // every read is a second later
  const sessions = new MemorySessionStore(clock);
  const raw: string[] = [];
  const app = await buildApp({
    logger: { ...loggerOptions, stream: { write: (line: string) => void raw.push(line) } },
    services: {
      pool,
      sessions,
      clock,
      loginThrottle: new LoginThrottle(new MemoryCounterStore()),
    },
  });
  const { id: sid } = await sessions.create({ userId: user.id, role: user.role }, clock());

  return {
    app,
    sessions,
    user,
    sid,
    updates: () => updateCount,
    logs: () => raw.join('\n'),
    change: (body, cookieSid = sid) =>
      app.inject({
        method: 'POST',
        url: URL,
        payload: body as Record<string, unknown>,
        headers: { ...fromSpa, cookie: `${COOKIE}=${cookieSid}` },
      }),
  };
}

const newCookie = (res: LightMyRequestResponse) => res.cookies.find((c) => c.name === COOKIE);

test('401 without a session', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: URL,
    headers: fromSpa,
    payload: { currentPassword: CURRENT, newPassword: NEW },
  });
  assert.equal(res.statusCode, 401);
});

test('success: 204, new hash stored, session rotated, other devices signed out', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  // Another device, signed in before the change.
  const other = await h.sessions.create({ userId: h.user.id, role: h.user.role });

  const res = await h.change({ currentPassword: CURRENT, newPassword: NEW });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['cache-control'], 'no-store');

  assert.ok(await verifyPassword(h.user.password_hash, NEW), 'new password verifies');
  assert.equal(await verifyPassword(h.user.password_hash, CURRENT), false);
  assert.ok(h.user.password_changed_at instanceof Date);

  const rotated = newCookie(res);
  assert.ok(rotated && rotated.value !== h.sid, 'a fresh session id is issued');
  assert.equal(await h.sessions.get(h.sid), null, 'the old session id is gone');
  const fresh = await h.sessions.get(rotated.value);
  assert.equal(fresh?.createdAt, h.user.password_changed_at.toISOString());

  // The rotated cookie keeps working; the old one doesn't.
  const me = (sid: string) =>
    h.app.inject({ url: '/api/v1/auth/me', headers: { cookie: `${COOKIE}=${sid}` } });
  assert.notEqual((await me(rotated.value)).statusCode, 401);
  assert.equal((await me(h.sid)).statusCode, 401);
  assert.equal((await me(other.id)).statusCode, 401, 'other devices are signed out');
});

test('wrong current password: 400 INVALID_CURRENT_PASSWORD, nothing changes', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const before = h.user.password_hash;

  const res = await h.change({ currentPassword: 'not the password!', newPassword: NEW });
  assert.equal(res.statusCode, 400);
  assert.equal((res.json() as { error: { code: string } }).error.code, 'INVALID_CURRENT_PASSWORD');
  assert.equal(h.updates(), 0);
  assert.equal(h.user.password_hash, before);
  assert.ok(await h.sessions.get(h.sid), 'the session is untouched');
  assert.equal(newCookie(res), undefined);
});

test('weak new password: 400 VALIDATION_ERROR listing the issues, nothing changes', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  const res = await h.change({ currentPassword: CURRENT, newPassword: 'short' });
  const body = res.json() as { error: { code: string; details: { fields: FieldError[] } } };
  assert.equal(res.statusCode, 400);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
  const { fields } = body.error.details;
  assert.ok(fields.every((f) => f.location === 'body' && f.path === 'newPassword'));
  assert.ok(fields.some((f) => /at least 12 characters/.test(f.message)));
  assert.equal(h.updates(), 0);
});

test('the policy uses the account context and rejects reusing the current password', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  const withName = await h.change({
    currentPassword: CURRENT,
    newPassword: 'asha-is-my-name-2026',
  });
  assert.match(withName.body, /must not contain your email address or name/);

  const same = await h.change({ currentPassword: CURRENT, newPassword: CURRENT });
  assert.match(same.body, /must be different from the current one/);
  assert.equal(h.updates(), 0);
});

test('malformed bodies are rejected by the schema', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  assert.equal((await h.change({ currentPassword: CURRENT })).statusCode, 400);
  assert.equal((await h.change({ currentPassword: '', newPassword: NEW })).statusCode, 400);
  assert.equal(h.updates(), 0);
});

test('guessing the current password is throttled with the login budget (429 after 5)', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  for (let i = 0; i < 5; i += 1) {
    const res = await h.change({ currentPassword: `wrong guess ${i}`, newPassword: NEW });
    assert.equal(res.statusCode, 400);
  }
  const blocked = await h.change({ currentPassword: CURRENT, newPassword: NEW });
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal(h.updates(), 0, 'even the right password is refused while throttled');
});

test('losing a race with a concurrent change is a 409 and keeps the session', async (t) => {
  const h = await harness({ raceLost: true });
  t.after(() => h.app.close());

  const res = await h.change({ currentPassword: CURRENT, newPassword: NEW });
  assert.equal(res.statusCode, 409);
  assert.ok(await h.sessions.get(h.sid));
});

test('passwords never reach the logs', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  await h.change({ currentPassword: 'a wrong guess here', newPassword: NEW });
  await h.change({ currentPassword: CURRENT, newPassword: 'short' });
  await h.change({ currentPassword: CURRENT, newPassword: NEW });

  const logs = h.logs();
  assert.match(logs, /auth\.password\.changed/);
  for (const secret of [CURRENT, NEW, 'a wrong guess here', 'short"']) {
    assert.ok(!logs.includes(secret), `log must not contain ${secret}`);
  }
});
