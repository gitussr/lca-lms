import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import type { UserRole } from '../../shared/auth-context.js';
import { loggerOptions } from '../../shared/logger.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';

/**
 * Epic 8 against a real database, with a clock the tests move. Who may call
 * each route is in the authorization matrix (F-1304).
 */

const reachable = await isServerReachable();
const START = Date.parse('2027-01-10T10:00:00.000Z');
const MINUTE = 60_000;
const URL_SECRET = 'https://meet.example/secret-room-7351';

test(
  'live classes (F-801, F-802, F-803)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let now = START;
    const logs: string[] = [];
    const apps: FastifyInstance[] = [];
    t.after(() => Promise.all(apps.map((a) => a.close())));

    /** A user with an app of their own, since actAs is fixed per app. */
    async function person(role: UserRole, fullName?: string) {
      const { user } = await seedUser(db.pool, { role, fullName });
      const app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (l: string) => logs.push(l) } },
        services: { pool: db.pool, clock: () => new Date(now) },
      });
      apps.push(app);
      actAs(app, { ...fakeAuthenticatedUser(role), id: user.id });
      const send = (
        method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
        url: string,
        body?: object,
      ) => app.inject({ method, url: `/api/v1${url}`, headers: fromSpa, payload: body });
      const ok = async (...args: Parameters<typeof send>) => {
        const res = await send(...args);
        assert.ok(res.statusCode < 300, `${args[0]} ${args[1]}: ${res.body}`);
        return res.statusCode === 204 ? null : res.json();
      };
      return { id: user.id, send, ok };
    }

    const admin = await person('admin');
    const meera = await person('teacher', 'Meera Sen');
    const riya = await person('student');
    const outsider = await person('student');

    async function course(slug: string, teacherIds: string[] = []) {
      const id = (await admin.ok('POST', '/admin/courses', { title: slug, slug })).course
        .id as string;
      await admin.ok('POST', `/admin/courses/${id}/publish`);
      if (teacherIds.length) await admin.ok('PUT', `/admin/courses/${id}/teachers`, { teacherIds });
      return id;
    }
    async function lesson(courseId: string, status = 'published') {
      const subject = (await admin.ok('POST', `/courses/${courseId}/subjects`, { title: status }))
        .subject.id;
      const chapter = (await admin.ok('POST', `/subjects/${subject}/chapters`, { title: 'Ch' }))
        .chapter.id;
      const id = (await admin.ok('POST', `/chapters/${chapter}/lessons`, { title: 'Naming' }))
        .lesson.id as string;
      await admin.ok('PATCH', `/chapters/${chapter}/lessons/${id}`, { status });
      return { id, url: `/chapters/${chapter}/lessons/${id}` };
    }
    const enroll = async (studentId: string, courseId: string) =>
      (await admin.ok('POST', '/admin/enrollments', { studentId, courseId })).enrollment
        .id as string;
    const at = (minutes: number) => new Date(START + minutes * MINUTE).toISOString();
    const input = (startMinutes: number, extra: object = {}) => ({
      title: '  Loops, live ',
      startsAt: at(startMinutes),
      durationMinutes: 60,
      meetingUrl: URL_SECRET,
      ...extra,
    });
    const mine = async (who = riya) => (await who.ok('GET', '/me/live-classes')).liveClasses;

    const python = await course('python', [meera.id]);
    const web = await course('web');
    await enroll(riya.id, python);
    const list = `/courses/${python}/live-classes`;

    t.beforeEach(async () => {
      now = START;
      logs.length = 0;
      await db.pool.query('DELETE FROM live_classes');
    });

    await t.test('a teacher schedules a class and hosts it', async () => {
      const naming = await lesson(python);
      const { liveClass } = await meera.ok('POST', list, input(120, { lessonId: naming.id }));
      assert.deepEqual(liveClass, {
        id: liveClass.id,
        title: 'Loops, live',
        startsAt: at(120),
        endsAt: at(180),
        status: 'scheduled',
        meetingUrl: URL_SECRET,
        inApp: false,
        hostName: 'Meera Sen',
        lesson: { id: naming.id, title: 'Naming' },
      });
      const page = await meera.ok('GET', list);
      assert.deepEqual(page.upcoming, [liveClass]);
      assert.deepEqual(page.past, []);
      assert.ok(page.lessons.some((l: { id: string }) => l.id === naming.id));

      const event = logs.find((l) => l.includes('live_class.scheduled'));
      assert.ok(event?.includes(liveClass.id));
      assert.ok(!logs.join('').includes('secret-room'), 'the link must never be logged');
    });

    await t.test('host of an admin’s class: the primary teacher, or nobody', async () => {
      const first = await admin.ok('POST', list, input(120));
      assert.equal(first.liveClass.hostName, 'Meera Sen');
      const second = await admin.ok('POST', `/courses/${web}/live-classes`, input(120));
      assert.equal(second.liveClass.hostName, null);
    });

    await t.test('refuses bad times, links and lessons, naming the field', async () => {
      const foreign = await lesson(web);
      const { liveClass } = await meera.ok('POST', list, input(120));
      for (const [field, value] of [
        ['startsAt', at(-11)],
        ['startsAt', at(400 * 24 * 60)],
        ['meetingUrl', 'http://meet.example/x'],
        ['meetingUrl', 'javascript:alert(1)'],
        ['lessonId', foreign.id],
        ['lessonId', '00000000-0000-4000-a000-000000000999'],
      ] as const) {
        for (const res of [
          await meera.send('POST', list, input(120, { [field]: value })),
          await meera.send('PATCH', `${list}/${liveClass.id}`, { [field]: value }),
        ]) {
          assert.equal(res.statusCode, 400, `${field}: ${res.body}`);
          assert.equal(res.json().error.details.fields[0].path, field);
        }
      }
      // Started 10 minutes ago and already over.
      const over = await meera.send('POST', list, input(-10, { durationMinutes: 5 }));
      assert.equal(over.statusCode, 400);
      assert.deepEqual((await meera.ok('GET', list)).upcoming, [liveClass], 'nothing changed');
    });

    await t.test('an unassigned teacher is refused before any input is judged', async () => {
      const res = await meera.send(
        'POST',
        `/courses/${web}/live-classes`,
        input(-500, { meetingUrl: 'nope' }),
      );
      assert.equal(res.statusCode, 403);
    });

    await t.test('reschedule keeps the duration; other fields stay as they were', async () => {
      const { liveClass } = await meera.ok('POST', list, input(120, { durationMinutes: 45 }));
      const one = `${list}/${liveClass.id}`;
      const moved = (await meera.ok('PATCH', one, { startsAt: at(300) })).liveClass;
      assert.deepEqual(moved, { ...liveClass, startsAt: at(300), endsAt: at(345) });
      const edited = await meera.ok('PATCH', one, {
        title: 'New',
        durationMinutes: 30,
        meetingUrl: 'https://zoom.example/2',
      });
      assert.deepEqual(edited.liveClass, {
        ...moved,
        title: 'New',
        endsAt: at(330),
        meetingUrl: 'https://zoom.example/2',
      });
    });

    await t.test('a class in progress can be extended but not ended in the past', async () => {
      const { liveClass } = await meera.ok('POST', list, input(10));
      const one = `${list}/${liveClass.id}`;
      now = START + 50 * MINUTE;
      // The form sends the unchanged start time along.
      const longer = { startsAt: liveClass.startsAt, durationMinutes: 90 };
      assert.equal((await meera.ok('PATCH', one, longer)).liveClass.endsAt, at(100));
      const shorter = await meera.send('PATCH', one, { durationMinutes: 30 });
      assert.equal(shorter.statusCode, 400);
    });

    await t.test('cancel: stays visible, once; then and when over, no changes', async () => {
      const cancelled = (await meera.ok('POST', list, input(120))).liveClass;
      const one = `${list}/${cancelled.id}`;
      assert.equal((await meera.ok('POST', `${one}/cancel`)).liveClass.status, 'cancelled');
      assert.equal((await meera.ok('POST', `${one}/cancel`)).liveClass.status, 'cancelled');
      assert.equal(logs.filter((l) => l.includes('live_class.cancelled')).length, 1);
      assert.equal((await meera.send('PATCH', one, { title: 'x' })).statusCode, 409);
      assert.equal((await meera.ok('GET', list)).upcoming[0].status, 'cancelled');

      const over = (await meera.ok('POST', list, input(0))).liveClass;
      now = START + 60 * MINUTE;
      const page = await meera.ok('GET', list);
      assert.deepEqual(
        page.past.map((c: { id: string }) => c.id),
        [over.id],
      );
      assert.equal(
        (await meera.send('PATCH', `${list}/${over.id}`, { title: 'x' })).statusCode,
        409,
      );
      assert.equal((await meera.send('POST', `${list}/${over.id}/cancel`)).statusCode, 409);
    });

    await t.test('an archived course is read-only', async () => {
      const old = await course('old');
      const url = `/courses/${old}/live-classes`;
      const { liveClass } = await admin.ok('POST', url, input(120));
      await admin.ok('POST', `/admin/courses/${old}/archive`);
      assert.equal((await admin.ok('GET', url)).upcoming.length, 1);
      assert.equal((await admin.send('POST', url, input(120))).statusCode, 409);
      assert.equal((await admin.send('POST', `${url}/${liveClass.id}/cancel`)).statusCode, 409);
    });

    await t.test('a student gets the link only inside the join window', async () => {
      const { liveClass } = await meera.ok('POST', list, input(60));
      const expected = {
        id: liveClass.id,
        title: 'Loops, live',
        course: { id: python, title: 'python' },
        lesson: null,
        hostName: 'Meera Sen',
        startsAt: at(60),
        endsAt: at(120),
        status: 'scheduled',
        joinOpensAt: at(45),
        inApp: false,
        meetingUrl: null as string | null,
      };
      for (const [minute, meetingUrl] of [
        [0, null],
        [44, null],
        [45, URL_SECRET],
        [119, URL_SECRET],
      ] as const) {
        now = START + minute * MINUTE;
        assert.deepEqual(
          await mine(),
          [{ ...expected, meetingUrl, canJoin: meetingUrl !== null }],
          `minute ${minute}`,
        );
        // The home page follows the same rule.
        const home = await riya.ok('GET', '/me/dashboard');
        assert.deepEqual(home.upcomingLiveClasses, [
          { ...expected, meetingUrl, canJoin: meetingUrl !== null },
        ]);
      }
      now = START + 120 * MINUTE;
      assert.deepEqual(await mine(), [], 'over');
    });

    await t.test('a cancelled class is shown without its link, even in the window', async () => {
      const { liveClass } = await meera.ok('POST', list, input(5));
      assert.equal((await mine())[0].meetingUrl, URL_SECRET);
      await meera.ok('POST', `${list}/${liveClass.id}/cancel`);
      const [seen] = await mine();
      assert.deepEqual([seen.status, seen.meetingUrl], ['cancelled', null]);
      assert.deepEqual((await meera.ok('GET', '/teacher/dashboard')).upcomingLiveClasses, []);
    });

    await t.test('only students who may open the course see its classes', async () => {
      const go = await course('golang');
      await admin.ok('POST', `/courses/${go}/live-classes`, input(5));
      const enrollment = await enroll(riya.id, go);
      assert.equal((await mine()).length, 1);
      assert.deepEqual(await mine(outsider), []);

      await admin.ok('PATCH', `/admin/enrollments/${enrollment}`, { status: 'suspended' });
      assert.deepEqual(await mine(), [], 'suspended');
      await admin.ok('PATCH', `/admin/enrollments/${enrollment}`, { status: 'active' });
      await admin.ok('POST', `/admin/courses/${go}/unpublish`);
      assert.deepEqual(await mine(), [], 'unpublished');
    });

    await t.test('students see the lesson’s name only while they can open it', async () => {
      const draft = await lesson(python, 'draft');
      const { liveClass } = await meera.ok('POST', list, input(60, { lessonId: draft.id }));
      assert.equal(liveClass.lesson.title, 'Naming');
      assert.equal((await mine())[0].lesson, null);
      await admin.ok('PATCH', draft.url, { status: 'published' });
      assert.equal((await mine())[0].lesson.title, 'Naming');
      await admin.ok('DELETE', draft.url);
      assert.equal((await mine())[0].lesson, null);
      // A later edit doesn't trip over the deleted lesson.
      await meera.ok('PATCH', `${list}/${liveClass.id}`, { title: 'Still fine' });
    });

    await t.test('the teacher dashboard has the next five, soonest first', async () => {
      await admin.ok('POST', `/courses/${web}/live-classes`, input(1));
      for (const minute of [60, 50, 40, 30, 20, 10]) await meera.ok('POST', list, input(minute));
      const { upcomingLiveClasses } = await meera.ok('GET', '/teacher/dashboard');
      assert.deepEqual(
        upcomingLiveClasses.map((c: { startsAt: string }) => c.startsAt),
        [10, 20, 30, 40, 50].map(at),
      );
      assert.equal(upcomingLiveClasses[0].meetingUrl, URL_SECRET);
      assert.deepEqual(upcomingLiveClasses[0].course, { id: python, title: 'python' });
    });
  },
);
