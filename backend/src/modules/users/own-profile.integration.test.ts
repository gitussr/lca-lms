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
 * F-203 against a real database, signed in as real students.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const URL = '/api/v1/me/profile';

interface Profile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

const reachable = await isServerReachable();

test(
  'student: own profile (F-203)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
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

    async function signedInStudent(fullName = 'Asha Roy', phone: string | null = '98765 43210') {
      const { user } = await seedUser(db.pool, {
        role: 'student',
        password: PASSWORD,
        fullName,
        phone,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email: user.email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200, res.body);
      const sid = res.cookies.find((c) => c.name === COOKIE)!.value;
      return { user, headers: { ...fromSpa, cookie: `${COOKIE}=${sid}` } };
    }

    await t.test('view: the student sees their own profile, and nothing more', async () => {
      const { user, headers } = await signedInStudent();
      const res = await app.inject({ url: URL, headers });
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      const profile = res.json().profile as Profile;
      assert.deepEqual(Object.keys(profile).sort(), [
        'createdAt',
        'email',
        'fullName',
        'id',
        'phone',
        'status',
        'updatedAt',
      ]);
      assert.equal(profile.id, user.id);
      assert.equal(profile.fullName, 'Asha Roy');
      assert.equal(profile.phone, '98765 43210');
    });

    await t.test('edit: name and phone; phone can be cleared', async () => {
      const { user, headers } = await signedInStudent();
      const res = await app.inject({
        method: 'PATCH',
        url: URL,
        headers,
        payload: { fullName: '  Asha R. ', phone: '+91 90000 11111' },
      });
      assert.equal(res.statusCode, 200, res.body);
      const after = res.json().profile as Profile;
      assert.equal(after.fullName, 'Asha R.');
      assert.equal(after.phone, '+91 90000 11111');

      const cleared = await app.inject({
        method: 'PATCH',
        url: URL,
        headers,
        payload: { phone: '' },
      });
      assert.equal((cleared.json().profile as Profile).phone, null);
      assert.equal((cleared.json().profile as Profile).fullName, 'Asha R.', 'untouched field kept');

      // The new name is what the rest of the app sees.
      const me = await app.inject({ url: '/api/v1/auth/me', headers });
      assert.equal(me.json().user.fullName, 'Asha R.');

      const line = raw.find((l) => l.includes('"me.profile.updated"'));
      assert.ok(line);
      assert.equal(JSON.parse(line).userId, user.id);
      assert.doesNotMatch(line, /Asha|90000 11111/, 'no PII in the log');
    });

    await t.test('cannot change email, role or status', async () => {
      const { user, headers } = await signedInStudent();
      const res = await app.inject({
        method: 'PATCH',
        url: URL,
        headers,
        payload: {
          fullName: 'Asha',
          email: 'new@example.test',
          role: 'admin',
          status: 'inactive',
          id: '00000000-0000-4000-a000-000000000999',
        },
      });
      assert.equal(res.statusCode, 200, res.body);

      const { rows } = await db.pool.query<{ email: string; role: string; status: string }>(
        'SELECT email, role, status FROM users WHERE id = $1',
        [user.id],
      );
      assert.deepEqual(rows[0], { email: user.email, role: 'student', status: 'active' });

      const only = await app.inject({
        method: 'PATCH',
        url: URL,
        headers,
        payload: { role: 'admin' },
      });
      assert.equal(only.statusCode, 400);
    });

    await t.test("cannot fetch or edit another student's profile", async () => {
      const asha = await signedInStudent('Asha Roy', '111');
      const ravi = await signedInStudent('Ravi Kumar', '222');

      // No id in the path; extra query parameters change nothing.
      const own = await app.inject({ url: `${URL}?id=${ravi.user.id}`, headers: asha.headers });
      assert.equal((own.json().profile as Profile).id, asha.user.id);
      assert.equal(
        (await app.inject({ url: `${URL}/${ravi.user.id}`, headers: asha.headers })).statusCode,
        404,
      );
      // The admin endpoints that do take an id are closed to students.
      assert.equal(
        (await app.inject({ url: `/api/v1/admin/students/${ravi.user.id}`, headers: asha.headers }))
          .statusCode,
        403,
      );

      await app.inject({
        method: 'PATCH',
        url: URL,
        headers: asha.headers,
        payload: { fullName: 'Changed', id: ravi.user.id, userId: ravi.user.id },
      });
      const raviNow = (await app.inject({ url: URL, headers: ravi.headers })).json()
        .profile as Profile;
      assert.equal(raviNow.fullName, 'Ravi Kumar', 'the other student is untouched');
      assert.equal(raviNow.phone, '222');
    });
  },
);
