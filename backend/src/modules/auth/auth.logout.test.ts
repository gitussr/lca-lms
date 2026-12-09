import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../app.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { LoginThrottle } from './login-throttle.js';
import type { SessionStore } from './session.store.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-104 paths that never reach Postgres: no cookie, an unknown cookie, and a
 * failing session store. The full login → logout → rejected flow is in
 * `auth.logout.integration.test.ts` (needs Postgres).
 */

const COOKIE = '__Host-lca_sid';

async function makeApp(sessions: SessionStore = new MemorySessionStore()) {
  return buildApp({
    services: { sessions, loginThrottle: new LoginThrottle(new MemoryCounterStore()) },
  });
}

const logout = (app: Awaited<ReturnType<typeof makeApp>>, sid?: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: sid ? { ...fromSpa, cookie: `${COOKIE}=${sid}` } : fromSpa,
  });

const clearedCookie = (res: Awaited<ReturnType<typeof logout>>) => {
  const cookie = res.cookies.find((c) => c.name === COOKIE);
  return (
    cookie !== undefined &&
    cookie.value === '' &&
    cookie.path === '/' &&
    cookie.httpOnly === true &&
    cookie.secure === true &&
    cookie.sameSite === 'Lax'
  );
};

test('logout without a cookie: 204, cookie cleared, not cacheable', async (t) => {
  const app = await makeApp();
  t.after(() => app.close());

  const res = await logout(app);
  assert.equal(res.statusCode, 204);
  assert.equal(res.body, '');
  assert.ok(clearedCookie(res));
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('logout with a stale or forged cookie still succeeds and clears it', async (t) => {
  const app = await makeApp();
  t.after(() => app.close());

  const res = await logout(app, 'stale-or-forged-session-id');
  assert.equal(res.statusCode, 204);
  assert.ok(clearedCookie(res));
  // Exactly one Set-Cookie for the session, even though the middleware also cleared it.
  const header = res.headers['set-cookie'];
  const lines = Array.isArray(header) ? header : [header];
  assert.equal(lines.filter((l) => l?.startsWith(`${COOKIE}=`)).length, 1);
});

test('logout only accepts POST', async (t) => {
  const app = await makeApp();
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/auth/logout' });
  assert.equal(res.statusCode, 404);
});

test('a store failure is a 500 (not a false "logged out"), but the cookie is still cleared', async (t) => {
  const failingDestroy: SessionStore = {
    create: () => Promise.reject(new Error('unused')),
    get: () => Promise.resolve(null),
    touch: () => Promise.resolve(),
    destroy: () => Promise.reject(new Error('store down')),
  };
  const app = await makeApp(failingDestroy);
  t.after(() => app.close());

  const res = await logout(app, 'some-session-id');
  assert.equal(res.statusCode, 500);
  assert.equal(res.json().error.code, 'INTERNAL');
  assert.ok(clearedCookie(res));
});
