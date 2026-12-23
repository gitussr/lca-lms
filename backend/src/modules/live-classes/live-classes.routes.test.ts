import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';

import { buildApp } from '../../app.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { fromSpa } from '../../test/http.js';

/**
 * Live-class input that is refused before Postgres is reached. Who may call
 * each route is in the authorization matrix (F-1304).
 */

const COURSE = '00000000-0000-4000-a000-000000000801';
const BASE = `/api/v1/courses/${COURSE}/live-classes`;
const ONE = `${BASE}/00000000-0000-4000-a000-000000000802`;

const untouchablePool = {
  connect: () => Promise.reject(new Error('the database must not be reached')),
  query: () => Promise.reject(new Error('the database must not be reached')),
} as unknown as Pool;

const VALID = {
  title: 'Loops, live',
  startsAt: '2027-01-10T10:00:00+05:30',
  durationMinutes: 60,
  meetingUrl: 'https://meet.example/abc',
};

async function admin(): Promise<FastifyInstance> {
  const app = await buildApp({ services: { pool: untouchablePool } });
  actAs(app, fakeAuthenticatedUser('admin'));
  return app;
}

test('schedule and update refuse malformed input with the field named', async (t) => {
  const app = await admin();
  t.after(() => app.close());
  for (const [field, value] of [
    ['title', '   '],
    ['title', 'x'.repeat(201)],
    ['startsAt', 'tomorrow'],
    // No offset: whose 10 o'clock?
    ['startsAt', '2027-01-10T10:00:00'],
    ['durationMinutes', 4],
    ['durationMinutes', 481],
    ['durationMinutes', 30.5],
    ['meetingUrl', ''],
    ['meetingUrl', `https://meet.example/${'x'.repeat(2000)}`],
    ['lessonId', 'not-a-uuid'],
  ] as const) {
    for (const [method, url, payload] of [
      ['POST', BASE, { ...VALID, [field]: value }],
      ['PATCH', ONE, { [field]: value }],
    ] as const) {
      const res = await app.inject({ method, url, headers: fromSpa, payload });
      assert.equal(res.statusCode, 400, `${method} ${field}=${String(value).slice(0, 30)}`);
      assert.equal(res.json().error.details.fields[0].path, field);
    }
  }
});

test('schedule needs every field but the lesson; update needs at least one known field', async (t) => {
  const app = await admin();
  t.after(() => app.close());
  for (const field of ['title', 'startsAt', 'durationMinutes', 'meetingUrl']) {
    const payload = Object.fromEntries(Object.entries(VALID).filter(([k]) => k !== field));
    const res = await app.inject({ method: 'POST', url: BASE, headers: fromSpa, payload });
    assert.equal(res.statusCode, 400, field);
  }
  for (const payload of [{}, { status: 'cancelled' }]) {
    const res = await app.inject({ method: 'PATCH', url: ONE, headers: fromSpa, payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
  }
});
