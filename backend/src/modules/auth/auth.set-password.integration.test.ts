import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from './login-throttle.js';
import { SET_PASSWORD_LINK_TTL_HOURS } from './set-password.service.js';

/**
 * F-109 against a real database: an admin issues a link, the user sets a
 * password with it.
 */

const PASSWORD = 'correct horse battery staple';
const NEW_PASSWORD = 'violet lantern harbour echo';
const COOKIE = '__Host-lca_sid';
const HOUR = 3_600_000;

const reachable = await isServerReachable();

test(
  'set-password links (F-109)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    let now: Date;
    let adminId: string;
    let adminSid: string;

    async function signIn(email: string, password = PASSWORD) {
      return app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password },
      });
    }
    const sidOf = (res: { cookies: { name: string; value: string }[] }) =>
      res.cookies.find((c) => c.name === COOKIE)!.value;

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      now = new Date('2026-12-09T10:00:00.000Z');
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: {
          pool: db.pool,
          sessions: new MemorySessionStore(() => now),
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
          clock: () => now,
        },
      });
      const { user } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      adminId = user.id;
      adminSid = sidOf(await signIn(user.email));
    });
    t.afterEach(async () => {
      await app.close();
    });

    const issue = (userId: string, sid = adminSid) =>
      app.inject({
        method: 'POST',
        url: `/api/v1/admin/users/${userId}/password-link`,
        headers: { ...fromSpa, cookie: `${COOKIE}=${sid}` },
      });
    async function issued(userId: string): Promise<string> {
      const res = await issue(userId);
      assert.equal(res.statusCode, 201, res.body);
      return res.json().token as string;
    }
    const setPassword = (token: string, newPassword = NEW_PASSWORD) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/set-password',
        headers: fromSpa,
        payload: { token, newPassword },
      });
    const userRow = async (id: string) =>
      (
        await db.pool.query<{ status: string; password_hash: string | null }>(
          'SELECT status, password_hash FROM users WHERE id = $1',
          [id],
        )
      ).rows[0]!;

    await t.test('happy path: a pending account sets its first password and signs in', async () => {
      const { user } = await seedUser(db.pool, { role: 'student', status: 'pending' });

      const res = await issue(user.id);
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      const { token, expiresAt } = res.json() as { token: string; expiresAt: string };
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(Date.parse(expiresAt), now.getTime() + SET_PASSWORD_LINK_TTL_HOURS * HOUR);

      const stored = await db.pool.query<{ token_hash: string; created_by: string }>(
        'SELECT token_hash, created_by FROM password_set_tokens WHERE user_id = $1',
        [user.id],
      );
      assert.equal(stored.rows.length, 1);
      assert.notEqual(stored.rows[0]!.token_hash, token, 'only the hash is stored');
      assert.equal(stored.rows[0]!.created_by, adminId);
      assert.ok(!raw.some((l) => l.includes(token)), 'the token is never logged');

      assert.equal((await signIn(user.email, NEW_PASSWORD)).statusCode, 401, 'not usable yet');

      const set = await setPassword(token);
      assert.equal(set.statusCode, 204, set.body);
      assert.equal(set.cookies.length, 0, 'setting a password does not sign in');
      assert.equal((await userRow(user.id)).status, 'active');
      assert.equal((await signIn(user.email, NEW_PASSWORD)).statusCode, 200);
      assert.ok(!raw.some((l) => l.includes(NEW_PASSWORD)), 'the password is never logged');
    });

    await t.test('reuse is rejected', async () => {
      const { user } = await seedUser(db.pool, { role: 'teacher', status: 'pending' });
      const token = await issued(user.id);
      assert.equal((await setPassword(token)).statusCode, 204);

      const again = await setPassword(token, 'another quite long passphrase');
      assert.equal(again.statusCode, 400);
      assert.equal(again.json().error.code, 'INVALID_SET_PASSWORD_LINK');
      assert.equal((await signIn(user.email, NEW_PASSWORD)).statusCode, 200, 'first password kept');
    });

    await t.test('expiry is rejected', async () => {
      const { user } = await seedUser(db.pool, { role: 'student', status: 'pending' });
      const token = await issued(user.id);
      now = new Date(now.getTime() + SET_PASSWORD_LINK_TTL_HOURS * HOUR);
      const res = await setPassword(token);
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, 'INVALID_SET_PASSWORD_LINK');
      assert.equal((await userRow(user.id)).password_hash, null);
    });

    await t.test(
      'a token only ever sets its own user; a newer link revokes the older',
      async () => {
        const { user: a } = await seedUser(db.pool, { role: 'student', status: 'pending' });
        const { user: b } = await seedUser(db.pool, { role: 'student', status: 'pending' });
        const tokenA = await issued(a.id);
        await issued(b.id);

        // Extra fields naming another user are stripped; the token decides.
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/set-password',
          headers: fromSpa,
          payload: { token: tokenA, newPassword: NEW_PASSWORD, userId: b.id, email: b.email },
        });
        assert.equal(res.statusCode, 204);
        assert.equal((await userRow(a.id)).status, 'active');
        assert.equal((await userRow(b.id)).password_hash, null, 'the other user is untouched');

        const first = await issued(b.id);
        const second = await issued(b.id);
        assert.equal((await setPassword(first)).statusCode, 400, 'older link revoked');
        assert.equal((await setPassword(second)).statusCode, 204);
      },
    );

    await t.test('reset: signs the user out everywhere; status unchanged', async () => {
      const { user } = await seedUser(db.pool, { role: 'teacher', password: PASSWORD });
      const sid = sidOf(await signIn(user.email));
      const token = await issued(user.id);

      now = new Date(now.getTime() + 1000);
      assert.equal((await setPassword(token)).statusCode, 204);
      const me = await app.inject({
        url: '/api/v1/auth/me',
        headers: { cookie: `${COOKIE}=${sid}` },
      });
      assert.equal(me.statusCode, 401, 'old session gone');
      assert.equal((await userRow(user.id)).status, 'active');
      assert.equal((await signIn(user.email)).statusCode, 401, 'old password gone');
    });

    await t.test('a rejected password does not use up the link', async () => {
      const { user } = await seedUser(db.pool, {
        role: 'student',
        status: 'pending',
        fullName: 'Asha Roy',
      });
      const token = await issued(user.id);
      const weak = await setPassword(token, 'short');
      assert.equal(weak.statusCode, 400);
      assert.equal(weak.json().error.code, 'VALIDATION_ERROR');
      assert.equal(weak.json().error.details.fields[0].path, 'newPassword');
      assert.equal((await setPassword(token)).statusCode, 204);
    });

    await t.test('issuing: not for yourself, archived or deactivated accounts', async () => {
      const self = await issue(adminId);
      assert.equal(self.statusCode, 403);
      assert.equal(self.json().error.code, 'CANNOT_RESET_OWN_PASSWORD');

      const { user: archived } = await seedUser(db.pool, { role: 'student', deletedAt: now });
      assert.equal((await issue(archived.id)).statusCode, 404);
      assert.equal((await issue('00000000-0000-4000-a000-000000000999')).statusCode, 404);

      const { user: inactive } = await seedUser(db.pool, { role: 'student', status: 'inactive' });
      assert.equal((await issue(inactive.id)).statusCode, 409);

      // Another admin is fine (an admin locked out needs a way back in).
      const { user: other } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      assert.equal((await issue(other.id)).statusCode, 201);
    });

    await t.test('a link stops working once the account is deactivated or archived', async () => {
      const { user } = await seedUser(db.pool, { role: 'student', password: PASSWORD });
      const token = await issued(user.id);
      await db.pool.query("UPDATE users SET status = 'inactive' WHERE id = $1", [user.id]);
      const res = await setPassword(token);
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.code, 'INVALID_SET_PASSWORD_LINK');

      const { user: other } = await seedUser(db.pool, { role: 'student', status: 'pending' });
      const otherToken = await issued(other.id);
      await db.pool.query('UPDATE users SET deleted_at = now() WHERE id = $1', [other.id]);
      assert.equal((await setPassword(otherToken)).statusCode, 400);
    });

    await t.test('no enumeration: every bad link gets the same answer', async () => {
      const { user } = await seedUser(db.pool, { role: 'student', status: 'pending' });
      const used = await issued(user.id);
      await setPassword(used);
      const bodies = await Promise.all(
        ['A'.repeat(43), used, 'short'].map(async (token) => {
          const res = await setPassword(token);
          assert.equal(res.statusCode, 400);
          const { code, message } = res.json().error as { code: string; message: string };
          return { code, message };
        }),
      );
      assert.deepEqual(bodies[0], bodies[1]);
      assert.deepEqual(bodies[1], bodies[2]);
    });
  },
);
