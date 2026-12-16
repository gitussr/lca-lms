import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-301 / F-302 checks that never reach Postgres: who may call each endpoint and
 * what input is accepted. The pool fails the test if it is ever used. Real
 * reads and writes are in `courses.integration.test.ts`.
 */

const ID = '00000000-0000-4000-a000-000000000301';
const BASE = '/api/v1/admin/courses';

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
  { method: 'POST', url: BASE, payload: { title: 'Python', slug: 'python' } },
  { method: 'GET', url: BASE },
  { method: 'GET', url: `${BASE}/${ID}` },
  { method: 'PATCH', url: `${BASE}/${ID}`, payload: { title: 'B' } },
  { method: 'POST', url: `${BASE}/${ID}/publish` },
  { method: 'POST', url: `${BASE}/${ID}/unpublish` },
  { method: 'POST', url: `${BASE}/${ID}/archive` },
  { method: 'PUT', url: `${BASE}/${ID}/teachers`, payload: { teacherIds: [] } },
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

test('create validates title, slug and description', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const create = (payload: object) =>
    app.inject({ method: 'POST', url: BASE, headers: fromSpa, payload });

  for (const [payload, path] of [
    [{ slug: 'python' }, 'title'],
    [{ title: '   ', slug: 'python' }, 'title'],
    [{ title: 'x'.repeat(201), slug: 'python' }, 'title'],
    [{ title: 'Python' }, 'slug'],
    [{ title: 'Python', slug: 'py' }, 'slug'],
    [{ title: 'Python', slug: 'x'.repeat(81) }, 'slug'],
    [{ title: 'Python', slug: 'Python-Basics' }, 'slug'],
    [{ title: 'Python', slug: 'python basics' }, 'slug'],
    [{ title: 'Python', slug: 'python--basics' }, 'slug'],
    [{ title: 'Python', slug: '-python' }, 'slug'],
    [{ title: 'Python', slug: 'python-' }, 'slug'],
    [{ title: 'Python', slug: 'python', description: 'x'.repeat(5001) }, 'description'],
  ] as const) {
    const res = await create(payload);
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    const fields = res.json().error.details.fields as { path: string }[];
    assert.equal(fields[0]?.path, path, JSON.stringify(payload));
  }
});

test('edit needs an editable field; list rejects bad filters; ids must be UUIDs', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const patch = (payload: object) =>
    app.inject({ method: 'PATCH', url: `${BASE}/${ID}`, headers: fromSpa, payload });

  // Empty, or only fields that can't be edited here (stripped → nothing left).
  for (const payload of [{}, { status: 'published' }, { createdBy: ID }]) {
    const res = await patch(payload);
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().error.code, 'VALIDATION_ERROR');
  }

  for (const query of ['page=0', 'pageSize=101', 'status=deleted', `q=${'x'.repeat(101)}`]) {
    const res = await app.inject({ url: `${BASE}?${query}` });
    assert.equal(res.statusCode, 400, query);
    assert.equal(res.json().error.details.fields[0].location, 'querystring');
  }

  const badId = await app.inject({ url: `${BASE}/42` });
  assert.equal(badId.statusCode, 400);
  assert.equal(badId.json().error.details.fields[0].path, 'id');
});

test('teachers: the list must be unique UUIDs and contain the primary', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
  const upper = 'ABCDEF00-0000-4000-A000-000000000001';

  for (const [payload, path] of [
    [{}, 'teacherIds'],
    [{ teacherIds: ['42'] }, 'teacherIds.0'],
    [{ teacherIds: Array.from({ length: 21 }, (_, i) => uuid(i)) }, 'teacherIds'],
    [{ teacherIds: [uuid(1), uuid(1)] }, 'teacherIds'],
    [{ teacherIds: [upper, upper.toLowerCase()] }, 'teacherIds'],
    [{ teacherIds: [uuid(1)], primaryTeacherId: uuid(2) }, 'primaryTeacherId'],
    [{ teacherIds: [], primaryTeacherId: uuid(1) }, 'primaryTeacherId'],
    [{ teacherIds: [uuid(1)], primaryTeacherId: 'x' }, 'primaryTeacherId'],
  ] as const) {
    const res = await app.inject({
      method: 'PUT',
      url: `${BASE}/${ID}/teachers`,
      headers: fromSpa,
      payload,
    });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().error.details.fields[0].path, path, JSON.stringify(payload));
  }
});

test('a cross-origin write is refused', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: BASE,
    headers: { origin: 'https://evil.example' },
    payload: { title: 'Python', slug: 'python' },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
});
