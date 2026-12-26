import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../../app.js';
import type { UserRole } from '../../shared/auth-context.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { FakeCallServer } from '../../test/calls.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';

/**
 * Live classes held in the LMS, against a real database and a stand-in for
 * the media server. Who may call each route is in the authorization matrix.
 */

const MINUTE = 60_000;
const START = Date.parse('2027-01-10T10:00:00.000Z');
const reachable = await isServerReachable();

test(
  'in-app live classes',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());
    let now = START;
    let logs: string[] = [];
    let calls = new FakeCallServer();

    async function person(role: UserRole, fullName: string, withCalls = true) {
      const { user } = await seedUser(db.pool, { role, fullName });
      const app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } },
        services: {
          pool: db.pool,
          clock: () => new Date(now),
          calls: withCalls
            ? {
                createPass: (...a) => calls.createPass(...a),
                setSpeaker: (...a) => calls.setSpeaker(...a),
                setHand: (...a) => calls.setHand(...a),
                closeRoom: (...a) => calls.closeRoom(...a),
              }
            : null,
        },
      });
      t.after(() => app.close());
      actAs(app, { ...fakeAuthenticatedUser(role), id: user.id });
      const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: object) =>
        app.inject({ method, url: `/api/v1${url}`, headers: fromSpa, payload });
      return { id: user.id, send };
    }

    const admin = await person('admin', 'Ada Admin');
    const teacher = await person('teacher', 'Meera Sen');
    const student = await person('student', 'Riya Das');
    const bare = await person('admin', 'No Calls', false);
    const course = (
      await db.pool.query<{ id: string }>(
        `INSERT INTO courses (title, slug, status, created_by)
         VALUES ('Python', 'python', 'published', $1) RETURNING id`,
        [admin.id],
      )
    ).rows[0]!.id;
    await db.pool.query(
      `INSERT INTO course_teacher (course_id, teacher_id, is_primary, assigned_by)
       VALUES ($1, $2, true, $3)`,
      [course, teacher.id, admin.id],
    );
    await db.pool.query(
      'INSERT INTO enrollments (student_id, course_id, enrolled_by) VALUES ($1, $2, $3)',
      [student.id, course, admin.id],
    );
    const list = `/courses/${course}/live-classes`;
    const body = {
      title: 'Loops',
      startsAt: new Date(START + 60 * MINUTE).toISOString(),
      durationMinutes: 60,
    };
    /** Starts an hour after START. */
    async function schedule(extra: object = {}) {
      const res = await teacher.send('POST', list, { ...body, ...extra });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().liveClass as { id: string; inApp: boolean; meetingUrl: string | null };
    }
    const at = (minute: number) => {
      now = START + minute * MINUTE;
    };

    t.beforeEach(async () => {
      at(0);
      logs = [];
      calls = new FakeCallServer();
      await db.pool.query('DELETE FROM live_classes');
      await db.pool.query("UPDATE enrollments SET status = 'active'");
    });

    await t.test('without a link a class is held in the app; it can change over', async () => {
      const c = await schedule();
      assert.deepEqual([c.inApp, c.meetingUrl], [true, null]);
      const change = async (meetingUrl: string | null) =>
        (await teacher.send('PATCH', `${list}/${c.id}`, { meetingUrl })).json().liveClass;
      assert.equal((await change('https://meet.example/a')).inApp, false);
      const outside = await teacher.send('POST', `${list}/${c.id}/join`);
      assert.equal(outside.statusCode, 409);
      assert.equal((await change(null)).inApp, true);
      const renamed = await teacher.send('PATCH', `${list}/${c.id}`, { title: 'While' });
      assert.equal(renamed.json().liveClass.inApp, true, 'other changes leave it in the app');
    });

    await t.test('a student gets in from 15 minutes before until the end', async () => {
      const c = await schedule();
      const join = () => student.send('POST', `/me/live-classes/${c.id}/join`);
      const listed = async () =>
        (await student.send('GET', '/me/live-classes')).json().liveClasses[0];
      at(44);
      assert.equal((await join()).statusCode, 409);
      assert.deepEqual([(await listed()).canJoin, (await listed()).inApp], [false, true]);
      assert.deepEqual(calls.asked, []);

      at(45);
      assert.equal((await listed()).canJoin, true);
      const res = await join();
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.deepEqual(res.json(), {
        url: 'wss://calls.example',
        token: 'secret-pass',
        title: 'Loops',
        endsAt: new Date(START + 120 * MINUTE).toISOString(),
      });
      const me = { id: student.id, name: 'Riya Das', role: 'student' };
      assert.deepEqual(calls.asked, [['pass', c.id, me]]);
      assert.ok(!logs.join('').includes('secret-pass'), 'passes are never logged');

      await db.pool.query("UPDATE enrollments SET status = 'suspended'");
      assert.equal((await join()).statusCode, 404);
      await db.pool.query("UPDATE enrollments SET status = 'active'");
      at(120);
      assert.equal((await join()).statusCode, 409);
    });

    await t.test('hands, and who may speak', async () => {
      const c = await schedule();
      assert.equal((await teacher.send('POST', `${list}/${c.id}/join`)).statusCode, 200, 'early');
      at(60);
      const hand = await student.send('PUT', `/me/live-classes/${c.id}/hand`, { raised: true });
      assert.equal(hand.statusCode, 204);
      const speaker = (id: string) =>
        teacher.send('PUT', `${list}/${c.id}/speakers/${id}`, { allowed: true });
      assert.equal((await speaker(student.id)).statusCode, 204);
      assert.equal((await speaker(admin.id)).statusCode, 404, 'only students of the course');
      assert.deepEqual(calls.asked.slice(1), [
        ['hand', c.id, student.id, true],
        ['speaker', c.id, student.id, true],
      ]);
    });

    await t.test('ending is for everyone and final, even before the planned start', async () => {
      for (const minute of [50, 90]) {
        at(0);
        const c = await schedule();
        at(minute);
        assert.equal((await teacher.send('POST', `${list}/${c.id}/end`)).statusCode, 204);
        assert.deepEqual(calls.asked.at(-1), ['close', c.id]);
        const again = await student.send('POST', `/me/live-classes/${c.id}/join`);
        assert.equal(again.statusCode, 409);
        const page = (await teacher.send('GET', list)).json();
        assert.ok(page.past.some((p: { id: string }) => p.id === c.id));
      }
    });

    await t.test(
      'cancelling sends everyone out, and works if the media server is down',
      async () => {
        const first = await schedule();
        await teacher.send('POST', `${list}/${first.id}/cancel`);
        assert.deepEqual(calls.asked, [['close', first.id]]);
        assert.equal((await teacher.send('POST', `${list}/${first.id}/join`)).statusCode, 409);

        const second = await schedule();
        calls.closeRoom = async () => {
          throw new Error('down');
        };
        const res = await teacher.send('POST', `${list}/${second.id}/cancel`);
        assert.equal(res.statusCode, 200);
        assert.equal(res.json().liveClass.status, 'cancelled');
      },
    );

    await t.test('without a media server a class needs a link', async () => {
      const c = await schedule();
      assert.equal((await teacher.send('GET', list)).json().callsAvailable, true);
      assert.equal((await bare.send('GET', list)).json().callsAvailable, false);
      const res = await bare.send('POST', list, body);
      assert.equal(res.statusCode, 400);
      assert.equal(res.json().error.details.fields[0].path, 'meetingUrl');
      const join = await bare.send('POST', `${list}/${c.id}/join`);
      assert.equal(join.json().error.code, 'CALLS_UNAVAILABLE');
      const rename = await bare.send('PATCH', `${list}/${c.id}`, { title: 'X', meetingUrl: null });
      assert.equal(rename.statusCode, 200, 'an existing one can still be edited');
    });
  },
);
