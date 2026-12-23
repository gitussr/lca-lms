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
 * F-201 against a real database, signed in as a real admin.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const BASE = '/api/v1/admin/students';

interface Student {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

const reachable = await isServerReachable();

test(
  'admin: manage students (F-201)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    let adminSid: string;
    let adminId: string;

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
      const { user } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      adminId = user.id;
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email: user.email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200);
      adminSid = res.cookies.find((c) => c.name === COOKIE)!.value;
    });
    t.afterEach(async () => {
      await app.close();
    });

    const headers = () => ({ ...fromSpa, cookie: `${COOKIE}=${adminSid}` });
    const create = (payload: object) =>
      app.inject({ method: 'POST', url: BASE, headers: headers(), payload });
    const list = (query = '') => app.inject({ url: `${BASE}${query}`, headers: headers() });
    const get = (id: string) => app.inject({ url: `${BASE}/${id}`, headers: headers() });
    const patch = (id: string, payload: object) =>
      app.inject({ method: 'PATCH', url: `${BASE}/${id}`, headers: headers(), payload });
    const archive = (id: string) =>
      app.inject({ method: 'POST', url: `${BASE}/${id}/archive`, headers: headers() });

    async function created(payload: object): Promise<Student> {
      const res = await create(payload);
      assert.equal(res.statusCode, 201, res.body);
      return res.json().student as Student;
    }

    await t.test('create: pending user + student profile in one go', async () => {
      const res = await create({
        fullName: '  Asha Roy ',
        email: 'Asha.Roy@Example.TEST', // format-checked as sent; normalized on save
        phone: ' +91 98765-43210 ',
      });
      assert.equal(res.statusCode, 201, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      const student = res.json().student as Student;
      assert.deepEqual(Object.keys(student).sort(), [
        'archivedAt',
        'createdAt',
        'email',
        'fullName',
        'id',
        'phone',
        'status',
        'updatedAt',
      ]);
      assert.equal(student.fullName, 'Asha Roy');
      assert.equal(student.email, 'asha.roy@example.test');
      assert.equal(student.phone, '+91 98765-43210');
      assert.equal(student.status, 'pending');
      assert.equal(student.archivedAt, null);

      const { rows } = await db.pool.query<{
        role: string;
        status: string;
        password_hash: string | null;
        profiles: string;
      }>(
        `SELECT u.role, u.status, u.password_hash,
                (SELECT count(*) FROM student_profiles p WHERE p.user_id = u.id) AS profiles
           FROM users u WHERE u.id = $1`,
        [student.id],
      );
      assert.deepEqual(rows[0], {
        role: 'student',
        status: 'pending',
        password_hash: null,
        profiles: '1',
      });

      const blankPhone = await created({
        fullName: 'No Phone',
        email: 'np@example.test',
        phone: '',
      });
      assert.equal(blankPhone.phone, null);
    });

    await t.test('duplicate email (any case, even archived) is 409 EMAIL_TAKEN', async () => {
      const first = await created({ fullName: 'Asha', email: 'asha@example.test' });

      const dup = await create({ fullName: 'Other', email: 'ASHA@example.test' });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'EMAIL_TAKEN');
      assert.deepEqual(dup.json().error.details.fields, [
        { location: 'body', path: 'email', message: 'is already in use' },
      ]);

      await archive(first.id);
      assert.equal(
        (await create({ fullName: 'Other', email: 'asha@example.test' })).statusCode,
        409,
        'an archived address is not reused',
      );

      const { rows } = await db.pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM users WHERE role = 'student'",
      );
      assert.equal(rows[0]?.n, '1', 'nothing half-created');

      // The same rule applies to edits, and to an admin's or teacher's address.
      const { user: teacher } = await seedUser(db.pool, { role: 'teacher' });
      const second = await created({ fullName: 'Ravi', email: 'ravi@example.test' });
      const clash = await patch(second.id, { email: teacher.email.toUpperCase() });
      assert.equal(clash.statusCode, 409);
      assert.equal(clash.json().error.code, 'EMAIL_TAKEN');
    });

    await t.test('list: paginated, newest first, with total', async () => {
      for (let i = 0; i < 5; i += 1) {
        await created({ fullName: `Student ${i}`, email: `s${i}@example.test` });
      }
      const page1 = await list('?pageSize=2');
      assert.equal(page1.statusCode, 200);
      const body1 = page1.json() as {
        items: Student[];
        page: number;
        pageSize: number;
        total: number;
      };
      assert.equal(body1.total, 5);
      assert.equal(body1.page, 1);
      assert.equal(body1.pageSize, 2);
      assert.deepEqual(
        body1.items.map((s) => s.fullName),
        ['Student 4', 'Student 3'],
      );

      const page3 = (await list('?pageSize=2&page=3')).json() as { items: Student[] };
      assert.deepEqual(
        page3.items.map((s) => s.fullName),
        ['Student 0'],
      );
      const beyond = (await list('?pageSize=2&page=9')).json() as {
        items: Student[];
        total: number;
      };
      assert.deepEqual(beyond.items, []);
      assert.equal(beyond.total, 5);

      const defaults = (await list()).json() as { page: number; pageSize: number };
      assert.equal(defaults.page, 1);
      assert.equal(defaults.pageSize, 20);
    });

    await t.test('list: search by name or email, literal wildcards, status filter', async () => {
      await created({ fullName: 'Asha Roy', email: 'asha@example.test' });
      await created({ fullName: 'Ravi Kumar', email: 'ravi@school.test' });
      await created({ fullName: 'Meena 100%', email: 'meena@example.test' });
      // Not a student: never listed here.
      await seedUser(db.pool, { role: 'teacher', fullName: 'Asha Teacher' });

      const names = async (query: string) =>
        ((await list(query)).json() as { items: Student[] }).items.map((s) => s.fullName).sort();

      assert.deepEqual(await names('?q=asha'), ['Asha Roy']);
      assert.deepEqual(await names('?q=SCHOOL'), ['Ravi Kumar']);
      assert.deepEqual(await names('?q=100%25'), ['Meena 100%']);
      assert.deepEqual(await names('?q=%25'), ['Meena 100%'], '% is not a wildcard');
      assert.deepEqual(await names('?q=_'), [], '_ is not a wildcard');
      assert.deepEqual(await names('?status=pending'), ['Asha Roy', 'Meena 100%', 'Ravi Kumar']);
      assert.deepEqual(await names('?status=active'), []);
    });

    await t.test('view: 200 for a student, 404 for unknown ids and non-students', async () => {
      const s = await created({ fullName: 'Asha', email: 'asha@example.test' });
      const res = await get(s.id);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().student, s);

      const { user: teacher } = await seedUser(db.pool, { role: 'teacher' });
      for (const id of ['00000000-0000-4000-a000-000000000999', teacher.id, adminId]) {
        const miss = await get(id);
        assert.equal(miss.statusCode, 404, id);
        assert.equal(miss.json().error.code, 'NOT_FOUND');
      }
    });

    await t.test('edit: name, email and phone; phone can be cleared', async () => {
      const s = await created({ fullName: 'Asha', email: 'asha@example.test', phone: '123' });

      const res = await patch(s.id, { fullName: 'Asha Roy', email: 'Asha.Roy@Example.test' });
      assert.equal(res.statusCode, 200, res.body);
      const after = res.json().student as Student;
      assert.equal(after.fullName, 'Asha Roy');
      assert.equal(after.email, 'asha.roy@example.test');
      assert.equal(after.phone, '123', 'untouched fields stay');

      const cleared = (await patch(s.id, { phone: null })).json().student as Student;
      assert.equal(cleared.phone, null);
      assert.ok(cleared.updatedAt >= s.updatedAt);

      const line = raw.find((l) => l.includes('"admin.account.updated"'));
      assert.ok(line);
      assert.ok(!line.includes('asha'), 'no PII in the log');

      const teacherEdit = await seedUser(db.pool, { role: 'teacher' });
      assert.equal((await patch(teacherEdit.user.id, { fullName: 'X' })).statusCode, 404);
    });

    await t.test('archive: soft delete, hidden from the list, read-only, signs out', async () => {
      const { user: student } = await seedUser(db.pool, { role: 'student', password: PASSWORD });
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email: student.email, password: PASSWORD },
      });
      const studentSid = login.cookies.find((c) => c.name === COOKIE)!.value;

      const res = await archive(student.id);
      assert.equal(res.statusCode, 200);
      const archived = res.json().student as Student;
      assert.ok(archived.archivedAt);

      const { rows } = await db.pool.query('SELECT 1 FROM users WHERE id = $1', [student.id]);
      assert.equal(rows.length, 1, 'never hard-deleted');

      const me = await app.inject({
        url: '/api/v1/auth/me',
        headers: { cookie: `${COOKIE}=${studentSid}` },
      });
      assert.equal(me.statusCode, 401, 'signed out at once');

      assert.equal(((await list()).json() as { total: number }).total, 0);
      const withArchived = (await list('?includeArchived=true')).json() as { items: Student[] };
      assert.deepEqual(
        withArchived.items.map((s) => s.id),
        [student.id],
      );
      assert.equal((await get(student.id)).json().student.archivedAt, archived.archivedAt);

      const edit = await patch(student.id, { fullName: 'Changed' });
      assert.equal(edit.statusCode, 409);
      assert.equal(edit.json().error.code, 'CONFLICT');

      const again = await archive(student.id);
      assert.equal(again.statusCode, 200, 'idempotent');
      assert.equal(again.json().student.archivedAt, archived.archivedAt, 'first archive time kept');
      assert.equal(raw.filter((l) => l.includes('"admin.account.archived"')).length, 1);
    });

    await t.test('create is logged with ids only', async () => {
      const s = await created({
        fullName: 'Asha',
        email: 'asha@example.test',
        phone: '+91 55555 00000',
      });
      const line = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'admin.account.created');
      assert.ok(line);
      assert.equal(line.actorId, adminId);
      assert.equal(line.targetUserId, s.id);
      assert.equal(line.targetRole, 'student');
      assert.doesNotMatch(JSON.stringify(line), /asha|55555 00000/i);
    });
  },
);
