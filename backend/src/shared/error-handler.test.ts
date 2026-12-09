import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../app.js';
import { requireRole } from '../modules/auth/authorize.js';
import { requireAuth } from '../modules/auth/session.middleware.js';
import { actAs, fakeAuthenticatedUser } from '../test/auth.js';
import { fromSpa } from '../test/http.js';
import {
  AppError,
  ConflictError,
  ERROR_CODES,
  ForbiddenError,
  InvalidCredentialsError,
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
  ValidationError,
  type ErrorCode,
} from './errors.js';

/**
 * F-1303: the error contract, end to end through the real app. Probe routes
 * live outside /api/v1 so the F-106 registration guard doesn't apply; the
 * shipped /api/v1 routes are exercised where they need no database.
 */

const SECRET_SQL = 'select password_hash from users where email = $1';
const INTERNAL_ID = '6f1c2b2e-1111-4a4a-9999-000000000042';

async function harness(): Promise<FastifyInstance> {
  const app = await buildApp();
  app.post(
    '/__test/echo',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email', 'profile'],
          properties: {
            email: { type: 'string', format: 'email' },
            profile: {
              type: 'object',
              required: ['name'],
              properties: { name: { type: 'string', minLength: 1 } },
            },
            tags: { type: 'array', items: { type: 'string', maxLength: 3 } },
          },
        },
        querystring: {
          type: 'object',
          properties: { page: { type: 'integer', minimum: 1 } },
        },
      },
    },
    async () => ({ ok: true }),
  );
  app.get('/__test/crash', async () => {
    const err = new Error(`relation "users" failed: ${SECRET_SQL} (${INTERNAL_ID})`);
    Object.assign(err, { code: '42P01', detail: SECRET_SQL });
    throw err;
  });
  app.get('/__test/app-500', async () => {
    throw new (class extends AppError {
      constructor() {
        super(500, 'INTERNAL', `boom for ${INTERNAL_ID}`, { sql: SECRET_SQL });
      }
    })();
  });
  app.get('/__test/throttled', async () => {
    throw new TooManyRequestsError(42);
  });
  app.get('/__test/conflict', async () => {
    throw new ConflictError('Already changed', { field: 'version' });
  });
  app.get('/__test/teacher-only', { preHandler: [requireAuth, requireRole('teacher')] }, () => ({
    ok: true,
  }));
  return app;
}

/** Asserts the standard envelope and returns its `error` part. */
function envelope(res: LightMyRequestResponse, status: number, code: ErrorCode) {
  assert.equal(res.statusCode, status, res.body);
  assert.match(String(res.headers['content-type']), /^application\/json/);
  assert.equal(res.headers['cache-control'], 'no-store');
  const body = res.json() as {
    error: { code: string; message: string; details?: unknown };
    requestId: string;
  };
  assert.deepEqual(Object.keys(body).sort(), ['error', 'requestId']);
  assert.equal(body.requestId, res.headers['x-request-id']);
  assert.equal(body.error.code, code);
  assert.ok(body.error.code in ERROR_CODES, 'code is in the catalogue');
  assert.equal(ERROR_CODES[code], status, 'status matches the catalogue');
  assert.equal(typeof body.error.message, 'string');
  assert.ok(body.error.message.length > 0);
  return body.error;
}

function assertNoLeak(res: LightMyRequestResponse): void {
  for (const secret of [SECRET_SQL, INTERNAL_ID, '42P01', 'FST_', 'stack', '    at ', '.ts:']) {
    assert.ok(!res.body.includes(secret), `response leaks ${JSON.stringify(secret)}: ${res.body}`);
  }
}

test('validation: 400 with one field error per problem, as location + dotted path', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const post = (payload: unknown, query = '') =>
    app.inject({
      method: 'POST',
      url: `/__test/echo${query}`,
      headers: { ...fromSpa, 'content-type': 'application/json' },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });

  const cases: [unknown, string, { location: string; path: string; message?: string }][] = [
    [{ profile: { name: 'A' } }, '', { location: 'body', path: 'email', message: 'is required' }],
    [
      { email: 'a@b.test', profile: {} },
      '',
      { location: 'body', path: 'profile.name', message: 'is required' },
    ],
    [{ email: 'not-an-email', profile: { name: 'A' } }, '', { location: 'body', path: 'email' }],
    [
      { email: 'a@b.test', profile: { name: 'A' }, tags: ['ok', 'toolong'] },
      '',
      { location: 'body', path: 'tags.1' },
    ],
    [
      { email: 'a@b.test', profile: { name: 'A' } },
      '?page=0',
      { location: 'querystring', path: 'page' },
    ],
    ['"just a string"', '', { location: 'body', path: '' }],
  ];
  for (const [payload, query, expected] of cases) {
    const res = await post(payload, query);
    const error = envelope(res, 400, 'VALIDATION_ERROR');
    const { fields } = error.details as { fields: Record<string, string>[] };
    assert.equal(fields.length, 1, JSON.stringify(fields));
    const [field] = fields;
    assert.equal(field!.location, expected.location);
    assert.equal(field!.path, expected.path);
    if (expected.message) assert.equal(field!.message, expected.message);
    assert.doesNotMatch(JSON.stringify(fields), /#\/|properties|schemaPath/, 'no schema internals');
  }
});

test('validation on a shipped route: login without an email', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: fromSpa,
    payload: { password: 'whatever-password' },
  });
  const error = envelope(res, 400, 'VALIDATION_ERROR');
  assert.deepEqual(error.details, {
    fields: [{ location: 'body', path: 'email', message: 'is required' }],
  });
});

test('auth: 401 UNAUTHORIZED without a session; 403 FORBIDDEN for the wrong role', async (t) => {
  const anonymous = await harness();
  t.after(() => anonymous.close());
  envelope(await anonymous.inject({ url: '/api/v1/auth/me' }), 401, 'UNAUTHORIZED');
  envelope(await anonymous.inject({ url: '/__test/teacher-only' }), 401, 'UNAUTHORIZED');

  const student = await harness();
  actAs(student, fakeAuthenticatedUser('student'));
  t.after(() => student.close());
  const forbidden = envelope(
    await student.inject({ url: '/__test/teacher-only' }),
    403,
    'FORBIDDEN',
  );
  assert.equal(forbidden.details, undefined);

  const teacher = await harness();
  actAs(teacher, fakeAuthenticatedUser('teacher'));
  t.after(() => teacher.close());
  assert.equal((await teacher.inject({ url: '/__test/teacher-only' })).statusCode, 200);
});

test('not found: 404 that does not echo the requested path or query', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const res = await app.inject({ url: '/api/v1/nope/<script>?token=secret-reset-token' });
  envelope(res, 404, 'NOT_FOUND');
  assert.doesNotMatch(res.body, /nope|script|secret-reset-token/);
});

test('server faults: generic 500 INTERNAL, nothing internal in the body', async (t) => {
  const app = await harness();
  t.after(() => app.close());

  for (const url of ['/__test/crash', '/__test/app-500']) {
    const res = await app.inject({ url });
    const error = envelope(res, 500, 'INTERNAL');
    assert.equal(error.message, 'Internal server error');
    assert.equal(error.details, undefined);
    assertNoLeak(res);
  }
});

test('framework client errors get our codes and messages, not Fastify internals', async (t) => {
  const app = await harness();
  t.after(() => app.close());
  const post = (headers: Record<string, string>, payload: string) =>
    app.inject({
      method: 'POST',
      url: '/__test/echo',
      headers: { ...fromSpa, ...headers },
      payload,
    });

  const malformed = await post({ 'content-type': 'application/json' }, '{"email": ');
  envelope(malformed, 400, 'BAD_REQUEST');
  assertNoLeak(malformed);
  assert.doesNotMatch(malformed.body, /Unexpected|JSON at position/);

  const tooLarge = await post({ 'content-type': 'application/json' }, `"${'x'.repeat(1_100_000)}"`);
  envelope(tooLarge, 413, 'PAYLOAD_TOO_LARGE');
  assertNoLeak(tooLarge);

  const wrongType = await post({ 'content-type': 'application/xml' }, '<a/>');
  envelope(wrongType, 415, 'UNSUPPORTED_MEDIA_TYPE');
  assertNoLeak(wrongType);
});

test('AppError 4xx keep their code, message and safe details; 429 sets Retry-After', async (t) => {
  const app = await harness();
  t.after(() => app.close());

  const conflict = envelope(await app.inject({ url: '/__test/conflict' }), 409, 'CONFLICT');
  assert.equal(conflict.message, 'Already changed');
  assert.deepEqual(conflict.details, { field: 'version' });

  const throttled = await app.inject({ url: '/__test/throttled' });
  envelope(throttled, 429, 'TOO_MANY_REQUESTS');
  assert.equal(throttled.headers['retry-after'], '42');
});

test('every error class uses the status its code has in the catalogue', () => {
  const errors: AppError[] = [
    new ValidationError([]),
    new UnauthorizedError(),
    new InvalidCredentialsError(),
    new ForbiddenError(),
    new NotFoundError(),
    new ConflictError(),
    new TooManyRequestsError(1),
  ];
  for (const err of errors) assert.equal(err.statusCode, ERROR_CODES[err.code], err.code);

  assert.throws(
    () =>
      new (class extends AppError {
        constructor() {
          super(500, 'FORBIDDEN', 'mismatch');
        }
      })(),
    /FORBIDDEN must be sent with HTTP 403/,
  );
});
