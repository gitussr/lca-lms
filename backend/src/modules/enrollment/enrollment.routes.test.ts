import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-501 checks that never reach Postgres: who may enroll and what input is
 * accepted. The pool fails the test if it is ever used. Real writes are in
 * `enrollment.integration.test.ts`.
 */

const STUDENT = '00000000-0000-4000-a000-000000000501';
const COURSE = '00000000-0000-4000-a000-000000000502';
const URL = '/api/v1/admin/enrollments';

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

async function appAs(role: 'admin' | 'teacher' | 'student' | null): Promise<FastifyInstance> {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, role ? fakeAuthenticatedUser(role) : null);
  return app;
}

test('enroll: 401 anonymous, 403 for teachers and students', async (t) => {
  for (const [role, status, code] of [
    [null, 401, 'UNAUTHORIZED'],
    ['teacher', 403, 'FORBIDDEN'],
    ['student', 403, 'FORBIDDEN'],
  ] as const) {
    const app = await appAs(role);
    t.after(() => app.close());
    const res = await app.inject({
      method: 'POST',
      url: URL,
      headers: fromSpa,
      payload: { studentId: STUDENT, courseId: COURSE },
    });
    assert.equal(res.statusCode, status, String(role));
    assert.equal(res.json().error.code, code);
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

test('enroll is refused without the SPA origin (CSRF)', async (t) => {
  const app = await appAs('admin');
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: URL,
    payload: { studentId: STUDENT, courseId: COURSE },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
});
