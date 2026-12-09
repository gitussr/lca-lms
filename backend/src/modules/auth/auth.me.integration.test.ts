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
 * F-107 end to end: real login → `GET /api/v1/auth/me` against real rows.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const ME = '/api/v1/auth/me';

const reachable = await isServerReachable();

test(
  'GET /auth/me (F-107)',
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

    const me = (sid: string) => app.inject({ url: ME, headers: { cookie: `${COOKIE}=${sid}` } });

    await t.test('student: own profile, role and profile record; no password hash', async () => {
      const { user } = await seedUser(db.pool, {
        role: 'student',
        password: PASSWORD,
        fullName: 'Asha Student',
        phone: '+15550001111',
      });
      const res = await me(await login(user.email));

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json(), {
        user: {
          id: user.id,
          email: user.email,
          fullName: 'Asha Student',
          role: 'student',
          status: 'active',
          createdAt: user.created_at.toISOString(),
          updatedAt: user.updated_at.toISOString(),
        },
        profile: { phone: '+15550001111' },
      });
      assert.doesNotMatch(res.body, /password|argon2/i);
      assert.ok(user.password_hash && !res.body.includes(user.password_hash));
    });

    await t.test('teacher gets the teacher profile; admin gets profile: null', async () => {
      const teacher = await seedUser(db.pool, { role: 'teacher', password: PASSWORD });
      const admin = await seedUser(db.pool, { role: 'admin', password: PASSWORD });

      const t1 = (await me(await login(teacher.user.email))).json() as {
        user: { role: string };
        profile: unknown;
      };
      const a1 = (await me(await login(admin.user.email))).json() as {
        user: { role: string };
        profile: unknown;
      };
      assert.equal(t1.user.role, 'teacher');
      assert.deepEqual(t1.profile, { phone: null });
      assert.equal(a1.user.role, 'admin');
      assert.equal(a1.profile, null);
    });

    await t.test('two signed-in users each see only their own record', async () => {
      const a = await seedUser(db.pool, { password: PASSWORD });
      const b = await seedUser(db.pool, { password: PASSWORD });
      const [sidA, sidB] = [await login(a.user.email), await login(b.user.email)];

      const bodyA = (await me(sidA)).body;
      const bodyB = (await me(sidB)).body;
      assert.ok(bodyA.includes(a.user.id) && !bodyA.includes(b.user.id));
      assert.ok(bodyB.includes(b.user.id) && !bodyB.includes(a.user.id));
    });

    await t.test('401 without a session and after the user is deactivated', async () => {
      assert.equal((await app.inject({ url: ME })).statusCode, 401);

      const { user } = await seedUser(db.pool, { password: PASSWORD });
      const sid = await login(user.email);
      assert.equal((await me(sid)).statusCode, 200);

      await db.pool.query(`UPDATE users SET status = 'inactive' WHERE id = $1`, [user.id]);
      assert.equal((await me(sid)).statusCode, 401);
    });
  },
);
