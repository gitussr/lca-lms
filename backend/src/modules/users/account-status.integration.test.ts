import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from '../auth/login-throttle.js';

/**
 * F-110 against a real database: an admin deactivates and reactivates
 * accounts through `PATCH /api/v1/admin/users/:id/status`, with real logins
 * and sessions on both sides.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const ME = '/api/v1/auth/me';

const reachable = await isServerReachable();

test(
  'account activation / deactivation (F-110)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    // Every read is a millisecond later, so "created before" comparisons are strict.
    let tick = Date.parse('2026-12-09T09:00:00.000Z');
    const clock = () => new Date((tick += 1));

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: {
          pool: db.pool,
          sessions: new MemorySessionStore(clock),
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
          clock,
        },
      });
    });
    t.afterEach(async () => {
      await app.close();
    });

    const login = (email: string) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password: PASSWORD },
      });

    async function sessionFor(email: string): Promise<string> {
      const res = await login(email);
      assert.equal(res.statusCode, 200, res.body);
      const sid = res.cookies.find((c) => c.name === COOKIE)?.value;
      assert.ok(sid);
      return sid;
    }

    const me = (sid: string) => app.inject({ url: ME, headers: { cookie: `${COOKIE}=${sid}` } });

    const setStatus = (adminSid: string, id: string, status: string) =>
      app.inject({
        method: 'PATCH',
        url: `/api/v1/admin/users/${id}/status`,
        headers: { ...fromSpa, cookie: `${COOKIE}=${adminSid}` },
        payload: { status },
      });

    async function adminSession() {
      const { user } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      return { admin: user, sid: await sessionFor(user.email) };
    }

    await t.test(
      'deactivating signs the user out and blocks login; reactivating does not revive old sessions',
      async () => {
        const { sid: adminSid } = await adminSession();
        const { user: student } = await seedUser(db.pool, { role: 'student', password: PASSWORD });
        const studentSid = await sessionFor(student.email);
        assert.equal((await me(studentSid)).statusCode, 200);

        const off = await setStatus(adminSid, student.id, 'inactive');
        assert.equal(off.statusCode, 200, off.body);
        assert.equal(off.json().user.status, 'inactive');
        assert.equal(off.json().user.id, student.id);
        assert.equal(off.headers['cache-control'], 'no-store');
        assert.ok(!('password_hash' in off.json().user) && !('passwordHash' in off.json().user));

        assert.equal((await me(studentSid)).statusCode, 401, 'active session lost at once');
        const denied = await login(student.email);
        assert.equal(denied.statusCode, 401);
        assert.equal(
          denied.json().error.code,
          'INVALID_CREDENTIALS',
          'same answer as a bad password',
        );

        // A second session the user had elsewhere, never touched while inactive.
        const on = await setStatus(adminSid, student.id, 'active');
        assert.equal(on.statusCode, 200);
        assert.equal(on.json().user.status, 'active');
        assert.equal((await me(studentSid)).statusCode, 401, 'old session stays dead');

        const fresh = await sessionFor(student.email);
        assert.equal((await me(fresh)).statusCode, 200, 'a new login works again');
      },
    );

    await t.test('a session the user never used while inactive is not revived either', async () => {
      const { sid: adminSid } = await adminSession();
      const { user: teacher } = await seedUser(db.pool, { role: 'teacher', password: PASSWORD });
      const laptop = await sessionFor(teacher.email);

      await setStatus(adminSid, teacher.id, 'inactive');
      await setStatus(adminSid, teacher.id, 'active');

      const res = await me(laptop);
      assert.equal(res.statusCode, 401);
      assert.ok(raw.some((l) => l.includes('"reason":"sessions_revoked"')));
    });

    await t.test('an admin cannot change their own status (lockout guard)', async () => {
      const { admin, sid } = await adminSession();

      for (const id of [admin.id, admin.id.toUpperCase()]) {
        const res = await setStatus(sid, id, 'inactive');
        assert.equal(res.statusCode, 403, id);
        assert.equal(res.json().error.code, 'CANNOT_CHANGE_OWN_STATUS');
      }
      const { rows } = await db.pool.query<{ status: string }>(
        'SELECT status FROM users WHERE id = $1',
        [admin.id],
      );
      assert.equal(rows[0]?.status, 'active');
      assert.equal((await me(sid)).statusCode, 200, 'still signed in');
    });

    await t.test('another admin can be deactivated', async () => {
      const { sid } = await adminSession();
      const { user: other } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      const otherSid = await sessionFor(other.email);

      assert.equal((await setStatus(sid, other.id, 'inactive')).statusCode, 200);
      assert.equal((await me(otherSid)).statusCode, 401);
      const res = await setStatus(otherSid, (await adminSession()).admin.id, 'inactive');
      assert.equal(res.statusCode, 401, 'the deactivated admin can no longer act');
    });

    await t.test('unknown and soft-deleted users are 404', async () => {
      const { sid } = await adminSession();
      const { user: gone } = await seedUser(db.pool, { deletedAt: new Date() });

      for (const id of ['00000000-0000-4000-a000-000000000999', gone.id]) {
        const res = await setStatus(sid, id, 'inactive');
        assert.equal(res.statusCode, 404, id);
        assert.equal(res.json().error.code, 'NOT_FOUND');
      }
    });

    await t.test('a pending account without a password cannot be activated (409)', async () => {
      const { sid } = await adminSession();
      const { user: pending } = await seedUser(db.pool, { status: 'pending' });

      const res = await setStatus(sid, pending.id, 'active');
      assert.equal(res.statusCode, 409);
      assert.equal(res.json().error.code, 'CONFLICT');

      const off = await setStatus(sid, pending.id, 'inactive');
      assert.equal(off.statusCode, 200, 'it can still be switched off');
      assert.equal((await setStatus(sid, pending.id, 'active')).statusCode, 409);
    });

    await t.test('setting the current status again changes nothing', async () => {
      const { sid } = await adminSession();
      const { user } = await seedUser(db.pool);

      await setStatus(sid, user.id, 'inactive');
      const before = await db.pool.query<{ sessions_revoked_at: Date; updated_at: Date }>(
        'SELECT sessions_revoked_at, updated_at FROM users WHERE id = $1',
        [user.id],
      );
      const again = await setStatus(sid, user.id, 'inactive');
      assert.equal(again.statusCode, 200);
      assert.equal(again.json().user.status, 'inactive');
      const after = await db.pool.query<{ sessions_revoked_at: Date; updated_at: Date }>(
        'SELECT sessions_revoked_at, updated_at FROM users WHERE id = $1',
        [user.id],
      );
      assert.deepEqual(after.rows[0], before.rows[0]);
      assert.equal(raw.filter((l) => l.includes('admin.user.status_changed')).length, 1);
    });

    await t.test('each change is logged with actor, target and transition, no email', async () => {
      const { admin, sid } = await adminSession();
      const { user } = await seedUser(db.pool, { role: 'teacher' });

      await setStatus(sid, user.id, 'inactive');
      const line = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'admin.user.status_changed');
      assert.ok(line);
      assert.equal(line.actorId, admin.id);
      assert.equal(line.targetUserId, user.id);
      assert.equal(line.targetRole, 'teacher');
      assert.equal(line.from, 'active');
      assert.equal(line.to, 'inactive');
      assert.ok(!JSON.stringify(line).includes(user.email));
    });
  },
);
