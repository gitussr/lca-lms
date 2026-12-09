import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from './login-throttle.js';
import { requireAuth } from './session.middleware.js';
import { sessionKey } from './session.store.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-104: real login → logout → the session is gone server-side and can no
 * longer be used, even by someone who kept a copy of the cookie.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const PROTECTED = '/api/v1/__test/protected';

const reachable = await isServerReachable();

test(
  'logout (F-104)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let sessions: MemorySessionStore;
    let raw: string[];

    t.beforeEach(async () => {
      await db.reset();
      sessions = new MemorySessionStore();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: {
          pool: db.pool,
          sessions,
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
        },
      });
      app.get(PROTECTED, { preHandler: requireAuth }, (request) => ({ user: request.user }));
    });
    t.afterEach(async () => {
      await app.close();
    });

    async function login(email: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200);
      const sid = res.cookies.find((c) => c.name === COOKIE)?.value;
      assert.ok(sid);
      return sid;
    }

    const withCookie = (sid: string) => ({ ...fromSpa, cookie: `${COOKIE}=${sid}` });

    await t.test('logout destroys the session; the old cookie is then rejected', async () => {
      const { user } = await seedUser(db.pool, { password: PASSWORD });
      const sid = await login(user.email);
      assert.equal(
        (await app.inject({ url: PROTECTED, headers: withCookie(sid) })).statusCode,
        200,
      );

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: withCookie(sid),
      });
      assert.equal(res.statusCode, 204);
      assert.equal(res.cookies.find((c) => c.name === COOKIE)?.value, '');
      assert.equal(sessions.entries.has(sessionKey(sid)), false);

      // A replayed copy of the cookie no longer authenticates.
      const replay = await app.inject({ url: PROTECTED, headers: withCookie(sid) });
      assert.equal(replay.statusCode, 401);
      assert.equal(replay.json().error.code, 'UNAUTHORIZED');
    });

    await t.test('logout is logged with the user, never the session ID', async () => {
      const { user } = await seedUser(db.pool, { password: PASSWORD });
      const sid = await login(user.email);
      await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: withCookie(sid) });

      const line = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'auth.logout');
      assert.equal(line?.userId, user.id);
      assert.equal(line?.hadSession, true);
      assert.ok(!raw.some((l) => l.includes(sid)), 'session ID must not appear in logs');
    });

    await t.test('logging out one session leaves the user’s other sessions alone', async () => {
      const { user } = await seedUser(db.pool, { password: PASSWORD });
      const laptop = await login(user.email);
      const phone = await login(user.email);

      await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: withCookie(laptop) });

      assert.equal(
        (await app.inject({ url: PROTECTED, headers: withCookie(laptop) })).statusCode,
        401,
      );
      assert.equal(
        (await app.inject({ url: PROTECTED, headers: withCookie(phone) })).statusCode,
        200,
      );
    });

    await t.test('logging out twice is harmless (idempotent 204)', async () => {
      const { user } = await seedUser(db.pool, { password: PASSWORD });
      const sid = await login(user.email);
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/logout',
          headers: withCookie(sid),
        });
        assert.equal(res.statusCode, 204);
      }
    });
  },
);
