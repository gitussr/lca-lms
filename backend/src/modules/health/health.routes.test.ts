import assert from 'node:assert/strict';
import test from 'node:test';

import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { READY_CACHE_MS } from './health.routes.js';

test('GET /api/v1/health returns ok with service metadata', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/health' });

  assert.equal(res.statusCode, 200);
  const responseBody = res.json() as Record<string, unknown>;
  assert.equal(responseBody.status, 'ok');
  assert.equal(responseBody.service, 'lca-lms-api');
  assert.equal(typeof responseBody.version, 'string');
  assert.equal(typeof responseBody.uptimeSeconds, 'number');
  assert.equal(typeof res.headers['x-request-id'], 'string');
});

test('unknown route returns 404 in the standard error shape', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());

  const res = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });

  assert.equal(res.statusCode, 404);
  const responseBody = res.json() as {
    error: { code: string; message: string };
    requestId: string;
  };
  assert.equal(responseBody.error.code, 'NOT_FOUND');
  assert.equal(typeof responseBody.error.message, 'string');
  assert.ok(responseBody.requestId.length > 0);
});

test('incoming x-request-id header is used as the correlation id', async (t) => {
  const app = await buildApp();
  t.after(() => app.close());

  const res = await app.inject({
    method: 'GET',
    url: '/api/v1/health',
    headers: { 'x-request-id': 'test-correlation-id' },
  });

  assert.equal(res.headers['x-request-id'], 'test-correlation-id');
});

const READY = '/api/v1/health/ready';

function fakePool(query: () => Promise<unknown>): Pool {
  return { query } as unknown as Pool;
}

test('GET /api/v1/health/ready is 200 only when Postgres and Redis both answer', async (t) => {
  const up = async (): Promise<void> => {};
  const down = async (): Promise<void> => {
    throw new Error('connect ECONNREFUSED 10.0.0.5');
  };
  const cases = [
    { database: up, redis: up, status: 200, body: { status: 'ok' } },
    { database: down, redis: up, status: 503, body: { status: 'unavailable' } },
    { database: up, redis: down, status: 503, body: { status: 'unavailable' } },
    { database: down, redis: down, status: 503, body: { status: 'unavailable' } },
  ];
  for (const c of cases) {
    const app = await buildApp({ services: { pool: fakePool(c.database), pingRedis: c.redis } });
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: READY });
    assert.equal(res.statusCode, c.status);
    // Exact body: which dependency failed, and why, must not leak.
    assert.deepEqual(res.json(), c.body);
    assert.equal(res.headers['cache-control'], 'no-store');
  }
});

test('readiness results are shared briefly, then checked again', async (t) => {
  let now = 1_000_000;
  let queries = 0;
  let databaseUp = true;
  const app = await buildApp({
    services: {
      pool: fakePool(async () => {
        queries += 1;
        if (!databaseUp) throw new Error('down');
      }),
      pingRedis: async () => {},
      clock: () => new Date(now),
    },
  });
  t.after(() => app.close());
  const probe = async (): Promise<number> =>
    (await app.inject({ method: 'GET', url: READY })).statusCode;

  assert.deepEqual(await Promise.all([probe(), probe(), probe()]), [200, 200, 200]);
  assert.equal(queries, 1);

  databaseUp = false;
  now += READY_CACHE_MS;
  assert.equal(await probe(), 503);
  assert.equal(queries, 2);
});
