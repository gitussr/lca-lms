import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import { loggerOptions } from '../../shared/logger.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { MemoryCounterStore, MemorySessionStore } from '../../test/memory-stores.js';
import { seedUser } from '../../test/seed.js';
import { LoginThrottle } from '../auth/login-throttle.js';

/**
 * F-301 against a real database, signed in as a real admin.
 */

const PASSWORD = 'correct horse battery staple';
const COOKIE = '__Host-lca_sid';
const BASE = '/api/v1/admin/courses';

interface Course {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  teachers: { id: string }[];
}

interface CoursePage {
  items: Course[];
  page: number;
  pageSize: number;
  total: number;
}

const reachable = await isServerReachable();

test(
  'admin: manage courses (F-301)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    let app: FastifyInstance;
    let raw: string[];
    let adminId: string;
    let adminSid: string;

    async function signIn(email: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        headers: fromSpa,
        payload: { email, password: PASSWORD },
      });
      assert.equal(res.statusCode, 200, res.body);
      return res.cookies.find((c) => c.name === COOKIE)!.value;
    }

    t.beforeEach(async () => {
      await db.reset();
      raw = [];
      app = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => raw.push(line) } },
        services: {
          pool: db.pool,
          sessions: new MemorySessionStore(),
          loginThrottle: new LoginThrottle(new MemoryCounterStore()),
        },
      });
      const { user } = await seedUser(db.pool, { role: 'admin', password: PASSWORD });
      adminId = user.id;
      adminSid = await signIn(user.email);
    });
    t.afterEach(async () => {
      await app.close();
    });

    const headers = (sid = adminSid) => ({ ...fromSpa, cookie: `${COOKIE}=${sid}` });
    const create = (payload: object) =>
      app.inject({ method: 'POST', url: BASE, headers: headers(), payload });
    const list = async (query = ''): Promise<CoursePage> => {
      const res = await app.inject({ url: `${BASE}${query}`, headers: headers() });
      assert.equal(res.statusCode, 200, res.body);
      return res.json() as CoursePage;
    };
    const get = (id: string) => app.inject({ url: `${BASE}/${id}`, headers: headers() });
    const patch = (id: string, payload: object) =>
      app.inject({ method: 'PATCH', url: `${BASE}/${id}`, headers: headers(), payload });
    const archive = (id: string) =>
      app.inject({ method: 'POST', url: `${BASE}/${id}/archive`, headers: headers() });
    const publish = (id: string, sid = adminSid) =>
      app.inject({ method: 'POST', url: `${BASE}/${id}/publish`, headers: headers(sid) });
    const unpublish = (id: string, sid = adminSid) =>
      app.inject({ method: 'POST', url: `${BASE}/${id}/unpublish`, headers: headers(sid) });

    async function created(payload: object): Promise<Course> {
      const res = await create(payload);
      assert.equal(res.statusCode, 201, res.body);
      return res.json().course as Course;
    }

    await t.test('create: always a draft, fields cleaned, creator recorded', async () => {
      const res = await create({
        title: '  Python Basics ',
        slug: 'python-basics',
        description: '  Variables, loops and functions.  ',
        status: 'published', // stripped: publishing is F-303
      });
      assert.equal(res.statusCode, 201, res.body);
      const course = res.json().course as Course;
      assert.deepEqual(Object.keys(course).sort(), [
        'archivedAt',
        'createdAt',
        'description',
        'id',
        'slug',
        'status',
        'teachers',
        'title',
        'updatedAt',
      ]);
      assert.equal(course.title, 'Python Basics');
      assert.equal(course.slug, 'python-basics');
      assert.equal(course.description, 'Variables, loops and functions.');
      assert.equal(course.status, 'draft');
      assert.equal(course.archivedAt, null);

      const { rows } = await db.pool.query<{ created_by: string }>(
        'SELECT created_by FROM courses WHERE id = $1',
        [course.id],
      );
      assert.equal(rows[0]?.created_by, adminId);

      const blank = await created({ title: 'No Description', slug: 'no-desc', description: ' ' });
      assert.equal(blank.description, null);

      const line = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .find((l) => l.event === 'admin.course.created');
      assert.equal(line?.courseId, course.id);
      assert.equal(line?.actorId, adminId);
    });

    await t.test('slug is unique, archived courses included', async () => {
      const first = await created({ title: 'Python', slug: 'python' });
      const dup = await create({ title: 'Python 2', slug: 'python' });
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.json().error.code, 'SLUG_TAKEN');
      assert.deepEqual(dup.json().error.details.fields, [
        { location: 'body', path: 'slug', message: 'is already in use' },
      ]);

      await archive(first.id);
      assert.equal(
        (await create({ title: 'Python 3', slug: 'python' })).statusCode,
        409,
        'an archived course keeps its slug',
      );

      const other = await created({ title: 'Java', slug: 'java' });
      const clash = await patch(other.id, { slug: 'python' });
      assert.equal(clash.statusCode, 409);
      assert.equal(clash.json().error.code, 'SLUG_TAKEN');
    });

    await t.test('list: paginated, newest first, searchable, filtered by status', async () => {
      for (let i = 0; i < 5; i += 1) {
        await created({ title: `Course ${i}`, slug: `course-${i}` });
      }
      const page1 = await list('?pageSize=2');
      assert.equal(page1.total, 5);
      assert.deepEqual(
        page1.items.map((c) => c.title),
        ['Course 4', 'Course 3'],
      );
      const page3 = await list('?pageSize=2&page=3');
      assert.deepEqual(
        page3.items.map((c) => c.title),
        ['Course 0'],
      );
      const defaults = await list();
      assert.equal(defaults.page, 1);
      assert.equal(defaults.pageSize, 20);

      const web = await created({ title: 'Web 100% Basics', slug: 'web-basics' });
      assert.deepEqual(
        (await list('?q=WEB')).items.map((c) => c.id),
        [web.id],
      );
      assert.deepEqual(
        (await list('?q=course-3')).items.map((c) => c.slug),
        ['course-3'],
      );
      assert.deepEqual(
        (await list('?q=%25')).items.map((c) => c.id),
        [web.id],
        '% matches literally',
      );
      assert.equal((await list('?q=_')).total, 0, '_ is not a wildcard');

      await archive(web.id);
      assert.equal((await list()).total, 5, 'archived courses hidden by default');
      assert.deepEqual(
        (await list('?status=archived')).items.map((c) => c.id),
        [web.id],
      );
      assert.equal((await list('?status=draft')).total, 5);
      assert.equal((await list('?status=published')).total, 0);
    });

    await t.test('view: 200 for any course, 404 for unknown ids', async () => {
      const course = await created({ title: 'Python', slug: 'python' });
      const res = await get(course.id);
      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json().course, course);
      const miss = await get('00000000-0000-4000-a000-000000000999');
      assert.equal(miss.statusCode, 404);
      assert.equal(miss.json().error.code, 'NOT_FOUND');
    });

    await t.test('edit: title, slug, description; description can be cleared', async () => {
      const course = await created({ title: 'Python', slug: 'python', description: 'Intro' });
      const res = await patch(course.id, { title: ' Python 101 ', slug: 'python-101' });
      assert.equal(res.statusCode, 200, res.body);
      const after = res.json().course as Course;
      assert.equal(after.title, 'Python 101');
      assert.equal(after.slug, 'python-101');
      assert.equal(after.description, 'Intro', 'untouched field kept');
      assert.equal(after.status, 'draft');

      const cleared = (await patch(course.id, { description: null })).json().course as Course;
      assert.equal(cleared.description, null);
      assert.ok(cleared.updatedAt >= course.updatedAt);

      const statusOnly = await patch(course.id, { status: 'published' });
      assert.equal(statusOnly.statusCode, 400, 'status is not editable here');
      assert.equal((await get(course.id)).json().course.status, 'draft');

      assert.equal(
        (await patch('00000000-0000-4000-a000-000000000999', { title: 'X' })).statusCode,
        404,
      );
    });

    await t.test('archive: kept, read-only, idempotent, logged once', async () => {
      const course = await created({ title: 'Python', slug: 'python' });
      const res = await archive(course.id);
      assert.equal(res.statusCode, 200);
      const archived = res.json().course as Course;
      assert.equal(archived.status, 'archived');
      assert.ok(archived.archivedAt);

      const { rows } = await db.pool.query('SELECT 1 FROM courses WHERE id = $1', [course.id]);
      assert.equal(rows.length, 1, 'never deleted');

      const edit = await patch(course.id, { title: 'Changed' });
      assert.equal(edit.statusCode, 409);
      assert.equal(edit.json().error.code, 'CONFLICT');

      const again = await archive(course.id);
      assert.equal(again.statusCode, 200);
      assert.equal(again.json().course.archivedAt, archived.archivedAt, 'first time kept');
      assert.equal(raw.filter((l) => l.includes('"admin.course.archived"')).length, 1);

      assert.equal((await archive('00000000-0000-4000-a000-000000000999')).statusCode, 404);
    });

    await t.test('publish / unpublish: draft ⇄ published, idempotent, logged', async () => {
      const course = await created({ title: 'Python', slug: 'python' });
      const res = await publish(course.id);
      assert.equal(res.statusCode, 200, res.body);
      const published = res.json().course as Course;
      assert.equal(published.status, 'published');
      assert.equal(published.archivedAt, null);
      assert.equal((await list('?status=published')).total, 1);
      assert.equal((await list('?status=draft')).total, 0);

      // The same state again changes and logs nothing.
      const again = await publish(course.id);
      assert.equal(again.statusCode, 200);
      assert.equal(again.json().course.updatedAt, published.updatedAt);

      const back = await unpublish(course.id);
      assert.equal(back.statusCode, 200, back.body);
      assert.equal(back.json().course.status, 'draft');
      assert.equal((await unpublish(course.id)).statusCode, 200);
      assert.equal((await publish(course.id)).json().course.status, 'published');

      const events = raw
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => String(l.event).match(/^admin\.course\.(un)?published$/));
      assert.deepEqual(
        events.map((e) => [e.event, e.courseId, e.actorId]),
        [
          ['admin.course.published', course.id, adminId],
          ['admin.course.unpublished', course.id, adminId],
          ['admin.course.published', course.id, adminId],
        ],
      );

      for (const unknown of [publish, unpublish]) {
        assert.equal((await unknown('00000000-0000-4000-a000-000000000999')).statusCode, 404);
      }
    });

    await t.test('unpublish keeps everything but the status', async () => {
      const course = await created({ title: 'Python', slug: 'python', description: 'Basics' });
      const { user: teacher } = await seedUser(db.pool, { role: 'teacher' });
      const assign = await app.inject({
        method: 'PUT',
        url: `${BASE}/${course.id}/teachers`,
        headers: headers(),
        payload: { teacherIds: [teacher.id] },
      });
      assert.equal(assign.statusCode, 200, assign.body);
      await publish(course.id);

      const after = (await unpublish(course.id)).json().course as Course;
      assert.equal(after.status, 'draft');
      assert.equal(after.title, 'Python');
      assert.equal(after.description, 'Basics');
      assert.deepEqual(
        after.teachers.map((x) => x.id),
        [teacher.id],
        'the assignment survives',
      );
    });

    await t.test('archived courses cannot be published or unpublished', async () => {
      const course = await created({ title: 'Python', slug: 'python' });
      await publish(course.id);
      assert.equal((await archive(course.id)).statusCode, 200);
      for (const action of [publish, unpublish]) {
        const res = await action(course.id);
        assert.equal(res.statusCode, 409);
        assert.equal(res.json().error.code, 'CONFLICT');
      }
      assert.equal((await get(course.id)).json().course.status, 'archived');
    });

    await t.test('teachers and students get 403 with a real session', async () => {
      const course = await created({ title: 'Python', slug: 'python' });
      for (const role of ['teacher', 'student'] as const) {
        const { user } = await seedUser(db.pool, { role, password: PASSWORD });
        const sid = await signIn(user.email);
        const view = await app.inject({ url: `${BASE}/${course.id}`, headers: headers(sid) });
        assert.equal(view.statusCode, 403, role);
        const write = await app.inject({
          method: 'POST',
          url: BASE,
          headers: headers(sid),
          payload: { title: 'Mine', slug: `mine-${role}` },
        });
        assert.equal(write.statusCode, 403, role);
        assert.equal((await publish(course.id, sid)).statusCode, 403, role);
        assert.equal((await unpublish(course.id, sid)).statusCode, 403, role);
      }
      assert.equal((await list()).total, 1, 'nothing was created');
      assert.equal((await get(course.id)).json().course.status, 'draft', 'still a draft');
    });
  },
);
