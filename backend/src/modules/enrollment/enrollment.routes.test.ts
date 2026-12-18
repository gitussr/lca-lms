import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-501 / F-502 checks that never reach Postgres: who may enroll or change an
 * enrollment, and what input is accepted. The pool fails the test if it is ever used. Real writes are in
 * `enrollment.integration.test.ts`.
 */

const STUDENT = '00000000-0000-4000-a000-000000000501';
const COURSE = '00000000-0000-4000-a000-000000000502';
const URL = '/api/v1/admin/enrollments';
const ENROLLMENT = '00000000-0000-4000-a000-000000000503';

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
  { method: 'POST', url: URL, payload: { studentId: STUDENT, courseId: COURSE } },
  { method: 'PATCH', url: `${URL}/${ENROLLMENT}`, payload: { status: 'suspended' } },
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

test('enroll validates both ids', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());

  for (const [payload, path] of [
    [{ courseId: COURSE }, 'studentId'],
    [{ studentId: STUDENT }, 'courseId'],
    [{ studentId: 'not-a-uuid', courseId: COURSE }, 'studentId'],
    [{ studentId: STUDENT, courseId: '' }, 'courseId'],
    [{ studentId: STUDENT, courseId: 42 }, 'courseId'],
  ] as const) {
    const res = await app.inject({ method: 'POST', url: URL, headers: fromSpa, payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    const fields = res.json().error.details.fields as { path: string }[];
    assert.ok(
      fields.some((f) => f.path === path),
      `${JSON.stringify(payload)} → ${JSON.stringify(fields)}`,
    );
  }
});

test('status change validates the id and the status', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());

  for (const [url, payload, path] of [
    [`${URL}/${ENROLLMENT}`, {}, 'status'],
    [`${URL}/${ENROLLMENT}`, { status: 'paused' }, 'status'],
    [`${URL}/${ENROLLMENT}`, { status: 'ACTIVE' }, 'status'],
    [`${URL}/${ENROLLMENT}`, { status: null }, 'status'],
    [`${URL}/not-a-uuid`, { status: 'active' }, 'id'],
  ] as const) {
    const res = await app.inject({ method: 'PATCH', url, headers: fromSpa, payload });
    assert.equal(res.statusCode, 400, `${url} ${JSON.stringify(payload)}`);
    assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    const fields = res.json().error.details.fields as { path: string }[];
    assert.ok(
      fields.some((f) => f.path === path),
      `${JSON.stringify(payload)} → ${JSON.stringify(fields)}`,
    );
  }
});

test('writes are refused without the SPA origin (CSRF)', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  for (const endpoint of ENDPOINTS) {
    const res = await app.inject(endpoint);
    assert.equal(res.statusCode, 403, `${endpoint.method} ${endpoint.url}`);
    assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
  }
});

test('GET /me/courses: 401 anonymous, 403 for admins and teachers', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['admin', 403, 'FORBIDDEN'],
    ['teacher', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({ url: '/api/v1/me/courses' });
    assert.equal(res.statusCode, status, String(role));
    assert.equal(res.json().error.code, code);
  }
});

test('GET /admin/enrollments: 401 anonymous, 403 for teachers and students', async (t) => {
  for (const [role, status] of [
    [null, 401],
    ['teacher', 403],
    ['student', 403],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({ url: URL });
    assert.equal(res.statusCode, status, String(role));
  }
});

test('GET /teacher/courses/:id/students: 401 anonymous, 403 for admins and students', async (t) => {
  for (const [role, status] of [
    [null, 401],
    ['admin', 403],
    ['student', 403],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({ url: `/api/v1/teacher/courses/${COURSE}/students` });
    assert.equal(res.statusCode, status, String(role));
  }
});

test('list and roster validate their query', async (t) => {
  const admin = await appAs('admin');
  t.after(() => admin.close());
  for (const [query, path] of [
    ['courseId=nope', 'courseId'],
    ['studentId=1', 'studentId'],
    ['status=paused', 'status'],
    ['page=0', 'page'],
    ['pageSize=101', 'pageSize'],
  ] as const) {
    const res = await admin.inject({ url: `${URL}?${query}` });
    assert.equal(res.statusCode, 400, query);
    const fields = res.json().error.details.fields as { path: string }[];
    assert.ok(
      fields.some((f) => f.path === path),
      `${query} → ${JSON.stringify(fields)}`,
    );
  }

  const teacher = await appAs('teacher');
  t.after(() => teacher.close());
  for (const url of [
    '/api/v1/teacher/courses/not-a-uuid/students',
    `/api/v1/teacher/courses/${COURSE}/students?status=gone`,
  ]) {
    const res = await teacher.inject({ url });
    assert.equal(res.statusCode, 400, url);
  }
});
