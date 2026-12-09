import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from './login-throttle.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-108 end to end against Postgres: real login on two devices, change the
 * password on one, then check sessions and logins with both passwords.
 */

const OLD = 'correct horse battery staple';
const NEW = 'a brand new passphrase 2026';
const COOKIE = '__Host-lca_sid';

const reachable = await isServerReachable();

test(
  'POST /auth/change-password (F-108)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;

    t.beforeEach(async () => {
      await db.reset();
      app = await buildApp({
        services: {
          pool: db.pool,
          sessions: new MemorySessionStore(),
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
        },
      });
    });
    t.afterEach(async () => {
      await app.close();
    });

    const login = (email: string, password: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password },
      });

    async function sessionFor(email: string): Promise<string> {
      const res = await login(email, OLD);
      assert.equal(res.statusCode, 200);
      const sid = res.cookies.find((c) => c.name === COOKIE)?.value;
      assert.ok(sid);
      return sid;
    }

    const me = (sid: string) =>
      app.inject({ url: '/api/v1/auth/me', headers: { cookie: `${COOKIE}=${sid}` } });
    const change = (sid: string, currentPassword: string, newPassword: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/change-password',
        headers: { ...fromSpa, cookie: `${COOKIE}=${sid}` },
        payload: { currentPassword, newPassword },
      });
    const storedHash = async (id: string) =>
      (
        await db.pool.query<{ password_hash: string; password_changed_at: Date | null }>(
          'SELECT password_hash, password_changed_at FROM users WHERE id = $1',
          [id],
        )
      ).rows[0];

    await t.test(
      'success: this device stays signed in, every other device is signed out',
      async () => {
        const { user } = await seedUser(db.pool, { password: OLD });
        const laptop = await sessionFor(user.email);
        const phone = await sessionFor(user.email);

        const res = await change(laptop, OLD, NEW);
        assert.equal(res.statusCode, 204);
        const rotated = res.cookies.find((c) => c.name === COOKIE)?.value;
        assert.ok(rotated && rotated !== laptop);

        assert.equal((await me(rotated)).statusCode, 200, 'this device, new cookie');
        assert.equal((await me(laptop)).statusCode, 401, 'this device, old cookie');
        assert.equal((await me(phone)).statusCode, 401, 'the other device');
        assert.ok((await storedHash(user.id))?.password_changed_at instanceof Date);

        assert.equal(
          (await login(user.email, OLD)).statusCode,
          401,
          'old password no longer works',
        );
        const fresh = await login(user.email, NEW);
        assert.equal(fresh.statusCode, 200, 'new password works');
        const freshSid = fresh.cookies.find((c) => c.name === COOKIE)?.value;
        assert.equal((await me(freshSid!)).statusCode, 200, 'a login after the change is valid');
      },
    );

    await t.test('wrong current password: 400 and nothing changes', async () => {
      const { user } = await seedUser(db.pool, { password: OLD });
      const sid = await sessionFor(user.email);
      const before = await storedHash(user.id);

      const res = await change(sid, 'not my password', NEW);
      assert.equal(res.statusCode, 400);
      assert.deepEqual(await storedHash(user.id), before);
      assert.equal((await me(sid)).statusCode, 200, 'still signed in');
    });

    await t.test('weak new password: 400 and nothing changes', async () => {
      const { user } = await seedUser(db.pool, { password: OLD });
      const sid = await sessionFor(user.email);
      const before = await storedHash(user.id);

      const res = await change(sid, OLD, 'password1234');
      assert.equal(res.statusCode, 400);
      assert.match(res.body, /too common/);
      assert.deepEqual(await storedHash(user.id), before);
    });

    await t.test("one user's change doesn't touch another user's sessions", async () => {
      const a = await seedUser(db.pool, { password: OLD });
      const b = await seedUser(db.pool, { password: OLD });
      const sidA = await sessionFor(a.user.email);
      const sidB = await sessionFor(b.user.email);

      assert.equal((await change(sidA, OLD, NEW)).statusCode, 204);
      assert.equal((await me(sidB)).statusCode, 200);
    });
  },
);
