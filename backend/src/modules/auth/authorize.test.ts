import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, FastifyRequest } from 'fastify';

import { buildApp } from '../../app.js';
import type { AuthenticatedUser, UserRole } from '../../shared/auth-context.js';
import { ForbiddenError } from '../../shared/errors.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { requireRole } from './authorize.js';
import { requireAuth } from './session.middleware.js';
import { fromSpa } from '../../test/http.js';

/**
 * F-106: role guards and default-deny route registration. No database or
 * session store involved — `actAs()` stands in for a resolved session, so
 * these run everywhere (the real session path is covered by F-105's
 * integration tests; the guards only read `request.user`).
 */

const ADMIN_ONLY = '/api/v1/__test/admin-only';
const TEACHER_OR_ADMIN = '/api/v1/__test/teacher-or-admin';

async function appWithGuardedRoutes(
  user: AuthenticatedUser | null,
  logStream?: { write(msg: string): void },
): Promise<FastifyInstance> {
  const app = await buildApp(
    logStream ? { logger: { ...loggerOptions, stream: logStream } } : undefined,
  );
  actAs(app, user);
  app.get(ADMIN_ONLY, { preHandler: requireRole('admin') }, () => ({ ok: true }));
  app.get(TEACHER_OR_ADMIN, { preHandler: requireRole('teacher', 'admin') }, () => ({
    ok: true,
  }));
  return app;
}

const matrix: { caller: UserRole | 'anonymous'; adminOnly: number; teacherOrAdmin: number }[] = [
  { caller: 'admin', adminOnly: 200, teacherOrAdmin: 200 },
  { caller: 'teacher', adminOnly: 403, teacherOrAdmin: 200 },
  { caller: 'student', adminOnly: 403, teacherOrAdmin: 403 },
  { caller: 'anonymous', adminOnly: 401, teacherOrAdmin: 401 },
];

for (const { caller, adminOnly, teacherOrAdmin } of matrix) {
  test(`${caller}: admin-only → ${adminOnly}, teacher-or-admin → ${teacherOrAdmin}`, async (t) => {
    const app = await appWithGuardedRoutes(
      caller === 'anonymous' ? null : fakeAuthenticatedUser(caller),
    );
    t.after(() => app.close());

    const a = await app.inject({ method: 'GET', url: ADMIN_ONLY });
    const b = await app.inject({ method: 'GET', url: TEACHER_OR_ADMIN });
    assert.equal(a.statusCode, adminOnly);
    assert.equal(b.statusCode, teacherOrAdmin);
  });
}

test('403 and 401 use the standard error shape and never list the roles that would pass', async (t) => {
  const student = await appWithGuardedRoutes(fakeAuthenticatedUser('student'));
  const anonymous = await appWithGuardedRoutes(null);
  t.after(() => Promise.all([student.close(), anonymous.close()]));

  const forbidden = await student.inject({ method: 'GET', url: TEACHER_OR_ADMIN });
  const body = forbidden.json() as { error: { code: string; message: string }; requestId: string };
  assert.equal(body.error.code, 'FORBIDDEN');
  assert.equal(typeof body.requestId, 'string');
  assert.doesNotMatch(forbidden.body, /teacher|admin/i);

  const unauthorized = await anonymous.inject({ method: 'GET', url: ADMIN_ONLY });
  assert.equal((unauthorized.json() as { error: { code: string } }).error.code, 'UNAUTHORIZED');
});

test('a denied request logs auth.forbidden with the caller and the allowed roles', async (t) => {
  const raw: string[] = [];
  const user = fakeAuthenticatedUser('student');
  const app = await appWithGuardedRoutes(user, { write: (msg) => void raw.push(msg) });
  t.after(() => app.close());

  await app.inject({ method: 'GET', url: TEACHER_OR_ADMIN });

  const line = raw
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .find((l) => l.event === 'auth.forbidden');
  assert.ok(line, 'expected an auth.forbidden log line');
  assert.equal(line.userId, user.id);
  assert.equal(line.role, 'student');
  assert.deepEqual(line.allowedRoles, ['teacher', 'admin']);
});

test('object-level checks compose after the role guard and only see permitted roles', async (t) => {
  const owner = fakeAuthenticatedUser('teacher');
  const seenBy: string[] = [];
  // Stand-in for a later ownership/enrollment guard (F-504 and later).
  const requireOwner = async (request: FastifyRequest): Promise<void> => {
    seenBy.push(request.user!.role);
    if (request.user!.id !== owner.id) throw new ForbiddenError();
  };

  const build = async (user: AuthenticatedUser | null): Promise<FastifyInstance> => {
    const app = await buildApp();
    actAs(app, user);
    app.get(
      '/api/v1/__test/owned',
      { preHandler: [requireRole('teacher', 'admin'), requireOwner] },
      () => ({ ok: true }),
    );
    return app;
  };

  const cases: [AuthenticatedUser | null, number][] = [
    [null, 401],
    [fakeAuthenticatedUser('student'), 403],
    [fakeAuthenticatedUser('teacher'), 403],
    [owner, 200],
  ];
  for (const [user, expected] of cases) {
    const app = await build(user);
    t.after(() => app.close());
    const res = await app.inject({ method: 'GET', url: '/api/v1/__test/owned' });
    assert.equal(res.statusCode, expected, `caller ${user?.role ?? 'anonymous'}`);
  }
  assert.deepEqual(seenBy, ['teacher', 'teacher'], 'the object check never ran for 401/role-403');
});

test('requireRole rejects a missing or unknown role at definition time', () => {
  // @ts-expect-error — at least one role is required by the type as well.
  assert.throws(() => requireRole(), TypeError);
  assert.throws(() => requireRole('superuser' as UserRole), /unknown role "superuser"/);
});

// --- Default-deny: a /api/v1 route must be guarded or explicitly public ----

async function registrationError(
  register: (app: FastifyInstance) => void,
): Promise<Error | undefined> {
  const app = await buildApp();
  try {
    register(app);
    await app.ready();
    return undefined;
  } catch (err) {
    return err as Error;
  } finally {
    await app.close();
  }
}

test('an unguarded /api/v1 route fails registration instead of being exposed', async () => {
  const err = await registrationError((app) => {
    app.get('/api/v1/__test/forgot-the-guard', () => ({ leaked: true }));
  });
  assert.match(String(err?.message), /GET \/api\/v1\/__test\/forgot-the-guard has no access guard/);
});

test('an ordinary preHandler is not mistaken for a guard', async () => {
  const err = await registrationError((app) => {
    app.post('/api/v1/__test/not-a-guard', { preHandler: async () => {} }, () => ({}));
  });
  assert.match(String(err?.message), /has no access guard/);
});

test('guarded, public and non-API routes all register', async () => {
  const err = await registrationError((app) => {
    app.get('/api/v1/__test/auth', { preHandler: requireAuth }, () => ({}));
    app.get('/api/v1/__test/role', { preHandler: requireRole('admin') }, () => ({}));
    app.get('/api/v1/__test/mixed', { preHandler: [async () => {}, requireAuth] }, () => ({}));
    app.get('/api/v1/__test/public', { config: { access: 'public' } }, () => ({}));
    app.get('/__test/outside-the-api', () => ({}));
  });
  assert.equal(err, undefined);
});

test('the shipped routes declare their access: health, login and logout are public', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
  const logout = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/logout',
    headers: fromSpa,
  });
  assert.equal(health.statusCode, 200);
  assert.equal(logout.statusCode, 204);
});
