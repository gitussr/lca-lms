import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';

import { buildApp } from '../app.js';
import { requireAuth } from '../modules/auth/session.middleware.js';
import { actAs, fakeAuthenticatedUser } from '../test/auth.js';
import { MemoryCounterStore } from './counter-store.js';
import { loggerOptions } from './logger.js';
import { RATE_LIMITS, RateLimiter } from './rate-limit.js';
import { fromSpa } from '../test/http.js';

/**
 * F-1301. Every limit is exercised through the real app with an in-memory
 * counter store whose clock the test controls, so "triggers" and "resets"
 * are both checked without waiting. The Redis store's own counter semantics
 * are covered by modules/auth/redis-stores.integration.test.ts.
 */

interface Harness {
  app: FastifyInstance;
  advance: (seconds: number) => void;
  logs: () => string;
}

async function harness(options: { logs?: boolean } = {}): Promise<Harness> {
  let now = Date.parse('2026-12-08T10:00:00.000Z');
  const raw: string[] = [];
  const app = await buildApp({
    // Logging only where a test reads it: it slows hundreds of requests down.
    ...(options.logs
      ? { logger: { ...loggerOptions, stream: { write: (line: string) => void raw.push(line) } } }
      : {}),
    services: { rateLimiter: new RateLimiter(new MemoryCounterStore(() => now)) },
  });
  return {
    app,
    advance: (seconds) => {
      now += seconds * 1000;
    },
    logs: () => raw.join('\n'),
  };
}

/** Sends `count` requests and returns the last response. */
async function send(
  app: FastifyInstance,
  count: number,
  request: InjectOptions,
): Promise<LightMyRequestResponse> {
  let last: LightMyRequestResponse | undefined;
  for (let i = 0; i < count; i += 1) last = await app.inject(request);
  assert.ok(last);
  return last;
}

const ME = { method: 'GET' as const, url: '/api/v1/auth/me' };

test('RateLimiter: allows max requests, then refuses with the time left; resets after the window', async () => {
  let now = 0;
  const limiter = new RateLimiter(new MemoryCounterStore(() => now));
  const rule = { name: 'unit', max: 3, windowSeconds: 60 };

  for (let i = 0; i < 3; i += 1) assert.deepEqual(await limiter.hit(rule, 'k'), { allowed: true });
  now += 20_000;
  assert.deepEqual(await limiter.hit(rule, 'k'), { allowed: false, retryAfterSeconds: 40 });
  assert.deepEqual(await limiter.hit(rule, 'other'), { allowed: true }, 'keys are independent');

  now += 40_000;
  assert.deepEqual(await limiter.hit(rule, 'k'), { allowed: true }, 'a new window starts');
});

test('global, anonymous: limited per IP with 429 + Retry-After, then resets', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const { max } = RATE_LIMITS.globalIp;

  const last = await send(h.app, max, { ...ME, remoteAddress: '203.0.113.1' });
  assert.equal(last.statusCode, 401, 'up to the limit, requests are answered normally');

  const blocked = await h.app.inject({ ...ME, remoteAddress: '203.0.113.1' });
  assert.equal(blocked.statusCode, 429);
  assert.equal((blocked.json() as { error: { code: string } }).error.code, 'TOO_MANY_REQUESTS');
  assert.equal(blocked.headers['retry-after'], '60');

  const otherIp = await h.app.inject({ ...ME, remoteAddress: '203.0.113.2' });
  assert.equal(otherIp.statusCode, 401, 'another IP has its own budget');

  h.advance(60);
  const afterWindow = await h.app.inject({ ...ME, remoteAddress: '203.0.113.1' });
  assert.equal(afterWindow.statusCode, 401, 'the limit resets with the window');
});

test('global, signed in: limited per user, so users behind one IP have separate budgets', async (t) => {
  const asha = fakeAuthenticatedUser('student');
  const ravi = fakeAuthenticatedUser('student');
  let current = asha;
  const h = await harness();
  h.app.addHook('onRequest', async (request) => {
    request.user = current;
  });
  h.app.get('/api/v1/__test/ping', { preHandler: requireAuth }, () => ({}));
  t.after(() => h.app.close());

  const ping = {
    method: 'GET' as const,
    url: '/api/v1/__test/ping',
    remoteAddress: '198.51.100.7',
  };
  const { max } = RATE_LIMITS.globalUser;
  assert.equal((await send(h.app, max, ping)).statusCode, 200);
  assert.equal((await h.app.inject(ping)).statusCode, 429, 'asha is over her limit');

  current = ravi;
  assert.equal((await h.app.inject(ping)).statusCode, 200, 'ravi, same IP, is not');
});

test('unmatched /api/v1 paths count; health and non-API paths are exempt', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const { max } = RATE_LIMITS.globalIp;

  const missing = { method: 'GET' as const, url: '/api/v1/no-such-thing' };
  assert.equal((await send(h.app, max, missing)).statusCode, 404);
  assert.equal((await h.app.inject(missing)).statusCode, 429);

  const health = await send(h.app, 5, { method: 'GET', url: '/api/v1/health' });
  assert.equal(health.statusCode, 200, 'health is never throttled, even from a blocked IP');
  assert.equal((await h.app.inject({ method: 'GET', url: '/outside' })).statusCode, 404);
});

test('login: limited per IP, and malformed bodies count', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  // Invalid body: rejected by the schema (400) after the limit has counted it.
  const login = {
    method: 'POST' as const,
    url: '/api/v1/auth/login',
    headers: fromSpa,
    payload: {},
    remoteAddress: '192.0.2.10',
  };
  const { max } = RATE_LIMITS.loginIp;

  assert.equal((await send(h.app, max, login)).statusCode, 400);
  assert.equal((await h.app.inject(login)).statusCode, 429);
});

test('login: limited per account across IPs; the email is never stored in the clear', async (t) => {
  const keys: string[] = [];
  const store = new MemoryCounterStore();
  const increment = store.increment.bind(store);
  store.increment = async (key, windowSeconds) => {
    keys.push(key);
    return increment(key, windowSeconds);
  };
  const app = await buildApp({ services: { rateLimiter: new RateLimiter(store) } });
  t.after(() => app.close());

  // An empty password fails the schema (minLength), so no database or Redis is needed.
  const attempt = (n: number) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: fromSpa,
      payload: { email: 'Asha.Roy@Example.test', password: '' },
      remoteAddress: `192.0.2.${n}`,
    });
  const { max } = RATE_LIMITS.loginAccount;
  for (let i = 0; i < max; i += 1) assert.equal((await attempt(i)).statusCode, 400);
  assert.equal((await attempt(200)).statusCode, 429, 'a fresh IP does not help');

  assert.ok(keys.some((k) => k.startsWith('rate:login-account:account:')));
  assert.ok(!keys.some((k) => /asha|example/i.test(k)), 'no email in counter keys');
});

test('change-password: limited per signed-in user; anonymous callers still get 401', async (t) => {
  const h = await harness();
  actAs(h.app, fakeAuthenticatedUser('teacher'));
  t.after(() => h.app.close());
  const change = {
    method: 'POST' as const,
    url: '/api/v1/auth/change-password',
    headers: fromSpa,
    payload: {},
  };
  const { max } = RATE_LIMITS.changePassword;

  assert.equal((await send(h.app, max, change)).statusCode, 400);
  assert.equal((await h.app.inject(change)).statusCode, 429);

  const anonymous = await harness();
  actAs(anonymous.app, null);
  t.after(() => anonymous.app.close());
  const valid = { ...change, payload: { currentPassword: 'x', newPassword: 'y' } };
  assert.equal((await anonymous.app.inject(valid)).statusCode, 401);
});

test('an exceeded limit logs rate_limit.exceeded with the rule name', async (t) => {
  const h = await harness({ logs: true });
  t.after(() => h.app.close());
  const login = {
    method: 'POST' as const,
    url: '/api/v1/auth/login',
    headers: fromSpa,
    payload: {},
  };

  await send(h.app, RATE_LIMITS.loginIp.max + 1, login);
  assert.match(h.logs(), /"event":"rate_limit.exceeded"/);
  assert.match(h.logs(), /"rule":"login-ip"/);
});
