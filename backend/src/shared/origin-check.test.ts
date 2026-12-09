import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../app.js';
import { MemorySessionStore } from '../test/memory-stores.js';
import { fromSpa, SPA_ORIGIN } from '../test/http.js';
import { loggerOptions } from './logger.js';

/**
 * F-1302. Every case goes through the real app, so the hook's position
 * (before the session is resolved) and the error envelope are covered too.
 */

const COOKIE = '__Host-lca_sid';
const LOGOUT = '/api/v1/auth/logout';
const EVIL = 'https://evil.example';

interface Harness {
  app: FastifyInstance;
  sessions: MemorySessionStore;
  /** Session-store reads, so a test can prove a rejected request never got that far. */
  sessionReads: () => number;
  /** A live session, as if the user had signed in. */
  sid: string;
  /** Requests that reached a handler. */
  handled: string[];
  logs: () => Record<string, unknown>[];
}

async function harness(options: { logs?: boolean } = {}): Promise<Harness> {
  const sessions = new MemorySessionStore();
  let reads = 0;
  const get = sessions.get.bind(sessions);
  sessions.get = async (id) => {
    reads += 1;
    return get(id);
  };
  const raw: string[] = [];
  const app = await buildApp({
    ...(options.logs
      ? { logger: { ...loggerOptions, stream: { write: (line: string) => void raw.push(line) } } }
      : {}),
    services: { sessions },
  });
  const handled: string[] = [];
  // Outside /api/v1, so the F-106 access guard doesn't apply to these probes.
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'GET'] as const) {
    app.route({
      method,
      url: '/__test/write',
      handler: async () => {
        handled.push(method);
        return { ok: true };
      },
    });
  }
  const { id } = await sessions.create({
    userId: '00000000-0000-4000-8000-000000000001',
    role: 'student',
  });
  return {
    app,
    sessions,
    sessionReads: () => reads,
    sid: id,
    handled,
    logs: () => raw.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

const withSession = (sid: string, headers: Record<string, string>) => ({
  ...headers,
  cookie: `${COOKIE}=${sid}`,
});

test('a forged cross-origin POST is rejected before the session is touched', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  const res = await h.app.inject({
    method: 'POST',
    url: LOGOUT,
    headers: withSession(h.sid, { origin: EVIL }),
  });

  assert.equal(res.statusCode, 403);
  assert.equal(res.json().error.code, 'ORIGIN_NOT_ALLOWED');
  assert.equal(h.sessionReads(), 0, 'session never resolved, so not renewed either');
  assert.equal(h.sessions.entries.size, 1, 'the victim stays signed in');
  assert.equal(res.headers['set-cookie'], undefined, 'no cookie is cleared or set');
});

test('the legitimate SPA request succeeds', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  // A real signed-in SPA write (session resolved from Postgres) is covered by
  // the F-103/F-104/F-108 integration tests, which all send the SPA's Origin.
  const logout = await h.app.inject({ method: 'POST', url: LOGOUT, headers: fromSpa });
  assert.equal(logout.statusCode, 204);

  const write = await h.app.inject({ method: 'POST', url: '/__test/write', headers: fromSpa });
  assert.equal(write.statusCode, 200);
  assert.deepEqual(h.handled, ['POST']);
});

test('PUT, PATCH and DELETE are checked like POST; GET is not', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
    const forged = await h.app.inject({ method, url: '/__test/write', headers: { origin: EVIL } });
    assert.equal(forged.statusCode, 403, `${method} from another origin`);
    const allowed = await h.app.inject({ method, url: '/__test/write', headers: fromSpa });
    assert.equal(allowed.statusCode, 200, `${method} from the SPA`);
  }
  const read = await h.app.inject({
    method: 'GET',
    url: '/__test/write',
    headers: { origin: EVIL },
  });
  assert.equal(read.statusCode, 200, 'safe methods are exempt (and must stay side-effect free)');
  assert.deepEqual(h.handled, ['PUT', 'PATCH', 'DELETE', 'GET']);
});

test('the Origin must match an allowed origin exactly', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const spa = new URL(SPA_ORIGIN);
  const lookalikes = [
    'null', // sandboxed iframe, data: URL, some cross-origin redirects
    `${SPA_ORIGIN}.evil.example`, // suffix trick
    `${spa.protocol}//evil.${spa.host}`, // subdomain
    `${spa.protocol === 'https:' ? 'http:' : 'https:'}//${spa.host}`, // other scheme
    `${spa.protocol}//${spa.hostname}:1`, // other port
    SPA_ORIGIN.toUpperCase(),
  ];

  for (const origin of lookalikes) {
    const res = await h.app.inject({ method: 'POST', url: '/__test/write', headers: { origin } });
    assert.equal(res.statusCode, 403, origin);
  }
  assert.deepEqual(h.handled, []);
});

test('without Origin, the Referer is checked instead', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const post = (referer: string) =>
    h.app.inject({ method: 'POST', url: '/__test/write', headers: { referer } });

  assert.equal((await post(`${SPA_ORIGIN}/teacher/courses?tab=2`)).statusCode, 200);
  assert.equal((await post(`${EVIL}/page`)).statusCode, 403);
  assert.equal((await post('not a url')).statusCode, 403);
  assert.equal(
    (await post(`${SPA_ORIGIN}/x`.replace(/^https?:/, 'ftp:'))).statusCode,
    403,
    'only http(s) referers count',
  );
});

test('a state-changing request with neither Origin nor Referer is rejected', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());

  const res = await h.app.inject({
    method: 'POST',
    url: LOGOUT,
    headers: { cookie: `${COOKIE}=${h.sid}` },
  });
  assert.equal(res.statusCode, 403);
  assert.equal(h.sessions.entries.size, 1);

  const unknownRoute = await h.app.inject({ method: 'POST', url: '/api/v1/nope' });
  assert.equal(unknownRoute.statusCode, 403, 'unknown paths too: nothing reaches routing');
});

test('CORS preflight: the SPA is allowed, another origin gets no CORS grant', async (t) => {
  const h = await harness();
  t.after(() => h.app.close());
  const preflight = (origin: string) =>
    h.app.inject({
      method: 'OPTIONS',
      url: LOGOUT,
      headers: { origin, 'access-control-request-method': 'POST' },
    });

  const spa = await preflight(SPA_ORIGIN);
  assert.equal(spa.headers['access-control-allow-origin'], SPA_ORIGIN);
  assert.equal(spa.headers['access-control-allow-credentials'], 'true');

  const evil = await preflight(EVIL);
  assert.notEqual(evil.headers['access-control-allow-origin'], EVIL);
  assert.notEqual(evil.headers['access-control-allow-origin'], '*');
});

test('a rejection logs csrf.rejected with the claimed origin but never the Referer', async (t) => {
  const h = await harness({ logs: true });
  t.after(() => h.app.close());

  await h.app.inject({ method: 'POST', url: '/__test/write?x=1', headers: { origin: EVIL } });
  await h.app.inject({
    method: 'POST',
    url: '/__test/write',
    headers: { referer: `${EVIL}/reset?token=secret-reset-token` },
  });

  const lines = h.logs().filter((l) => l.event === 'csrf.rejected');
  assert.equal(lines.length, 2);
  assert.deepEqual(
    lines.map((l) => [l.reason, l.method, l.path, l.origin]),
    [
      ['origin-mismatch', 'POST', '/__test/write', EVIL],
      ['referer-mismatch', 'POST', '/__test/write', null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(h.logs()), /secret-reset-token/);
});
