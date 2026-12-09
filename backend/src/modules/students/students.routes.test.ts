import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';
import { likePattern } from '../users/accounts.service.js';

/**
 * F-201 checks that never reach Postgres: who may call each endpoint and
 * what input is accepted. The pool fails the test if it is ever used. Real
 * reads and writes are in `students.integration.test.ts`.
 */

const ID = '00000000-0000-4000-a000-000000000201';

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

async function appAs(role: 'admin' | 'teacher' | 'student' | null): Promise<FastifyInstance> {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, role ? fakeAuthenticatedUser(role) : null);
  return app;
}

const ENDPOINTS: InjectOptions[] = [
  { method: 'POST', url: '/api/v1/admin/students', payload: { fullName: 'A', email: 'a@b.test' } },
  { method: 'GET', url: '/api/v1/admin/students' },
  { method: 'GET', url: `/api/v1/admin/students/${ID}` },
  { method: 'PATCH', url: `/api/v1/admin/students/${ID}`, payload: { fullName: 'B' } },
  { method: 'POST', url: `/api/v1/admin/students/${ID}/archive` },
];

test('every endpoint: 401 anonymous, 403 for teachers and students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['teacher', 403, 'FORBIDDEN'],
    ['student', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    for (const endpoint of ENDPOINTS) {
      const res = await app.inject({ ...endpoint, headers: fromSpa });
      assert.equal(res.statusCode, status, `${role} ${endpoint.method} ${endpoint.url}`);
      assert.equal(res.json().error.code, code);
    }
  }
});

test('create validates name, email and phone', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const create = (payload: object) =>
    app.inject({ method: 'POST', url: '/api/v1/admin/students', headers: fromSpa, payload });

  for (const [payload, path] of [
    [{ email: 'a@b.test' }, 'fullName'],
    [{ fullName: '   ', email: 'a@b.test' }, 'fullName'],
    [{ fullName: 'x'.repeat(201), email: 'a@b.test' }, 'fullName'],
    [{ fullName: 'Asha' }, 'email'],
    [{ fullName: 'Asha', email: 'not-an-email' }, 'email'],
    [{ fullName: 'Asha', email: 'a@b.test', phone: 'call me maybe' }, 'phone'],
    [{ fullName: 'Asha', email: 'a@b.test', phone: '1'.repeat(33) }, 'phone'],
  ] as const) {
    const res = await create(payload);
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    const fields = res.json().error.details.fields as { path: string }[];
    assert.equal(fields[0]?.path, path, JSON.stringify(payload));
  }
});

test('edit needs at least one field; list rejects bad paging and filters', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());

  const empty = await app.inject({
    method: 'PATCH',
    url: `/api/v1/admin/students/${ID}`,
    headers: fromSpa,
    payload: {},
  });
  assert.equal(empty.statusCode, 400);

  for (const query of [
    'page=0',
    'pageSize=0',
    'pageSize=101',
    'status=deleted',
    `q=${'x'.repeat(101)}`,
  ]) {
    const res = await app.inject({ url: `/api/v1/admin/students?${query}` });
    assert.equal(res.statusCode, 400, query);
    assert.equal(res.json().error.details.fields[0].location, 'querystring');
  }

  const badId = await app.inject({ url: '/api/v1/admin/students/42' });
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.details.fields[0].path, 'id');
});

test('search terms match literally: LIKE wildcards are escaped', () => {
  assert.equal(likePattern('asha'), '%asha%');
  assert.equal(likePattern('100%_\\'), '%100\\%\\_\\\\%');
});
