import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';

import type { FastifyInstance } from 'fastify';

import { buildApp } from '../../app.js';
import type { UserRole } from '../../shared/auth-context.js';
import { loggerOptions } from '../../shared/logger.js';
import { RATE_LIMITS } from '../../shared/rate-limit.js';
import { actAs, fakeAuthenticatedUser } from '../../test/auth.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from '../../test/db.js';
import { fromSpa } from '../../test/http.js';
import { seedUser } from '../../test/seed.js';
import { createTestVideoStore, fakeMp4, fakeWebm } from '../../test/video.js';

/**
 * F-701 to F-703 against a real database, disk and HTTP connection. Who may
 * call the routes at all is in the authorization matrix (F-1304).
 */

const MIB = 1024 * 1024;
const reachable = await isServerReachable();

test(
  'lesson videos (F-701, F-702, F-703)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());

    const open: (() => Promise<unknown>)[] = [];
    let videos: Awaited<ReturnType<typeof createTestVideoStore>>;
    let logs: string[];
    let ids: Record<'admin' | 'teacher' | 'student' | 'course' | 'chapter' | 'lesson', string>;
    let asAdmin: string;
    let asTeacher: string;
    let asStudent: string;

    /** The API on a real port, as one user. */
    async function serve(role: UserRole, id: string): Promise<string> {
      const app: FastifyInstance = await buildApp({
        logger: { ...loggerOptions, stream: { write: (line: string) => logs.push(line) } },
        services: { pool: db.pool, videoStore: videos.store },
      });
      actAs(app, { ...fakeAuthenticatedUser(role), id });
      open.push(() => app.close());
      return `${await app.listen({ port: 0, host: '127.0.0.1' })}/api/v1`;
    }

    const one = async (sql: string, values: unknown[]): Promise<string> =>
      (await db.pool.query<{ id: string }>(`${sql} RETURNING id`, values)).rows[0]!.id;

    t.beforeEach(async () => {
      await db.reset();
      logs = [];
      videos = await createTestVideoStore();
      const [admin, teacher, student] = await Promise.all(
        (['admin', 'teacher', 'student'] as const).map(
          async (role) => (await seedUser(db.pool, { role })).user.id,
        ),
      );
      const course = await one(
        "INSERT INTO courses (title, slug, status, created_by) VALUES ('Course', 'course', 'published', $1)",
        [admin],
      );
      await db.pool.query(
        'INSERT INTO course_teacher (course_id, teacher_id, is_primary, assigned_by) VALUES ($1, $2, true, $3)',
        [course, teacher, admin],
      );
      await db.pool.query(
        'INSERT INTO enrollments (student_id, course_id, enrolled_by) VALUES ($1, $2, $3)',
        [student, course, admin],
      );
      const subject = await one(
        "INSERT INTO subjects (course_id, title, position) VALUES ($1, 'S', 1)",
        [course],
      );
      const chapter = await one(
        "INSERT INTO chapters (subject_id, title, position) VALUES ($1, 'Ch', 1)",
        [subject],
      );
      const lesson = await one(
        "INSERT INTO lessons (chapter_id, title, status, position) VALUES ($1, 'L', 'published', 1)",
        [chapter],
      );
      ids = {
        admin: admin!,
        teacher: teacher!,
        student: student!,
        course,
        chapter,
        lesson,
      };
      asAdmin = await serve('admin', ids.admin);
      asTeacher = await serve('teacher', ids.teacher);
      asStudent = await serve('student', ids.student);
    });
    t.afterEach(async () => {
      await Promise.all(open.splice(0).map((close) => close()));
      await videos.cleanUp();
    });

    const lessonPath = () => `/chapters/${ids.chapter}/lessons/${ids.lesson}`;
    const upload = (base: string, file: Buffer, filename = 'Lesson 1.mp4') =>
      fetch(`${base}${lessonPath()}/video?filename=${encodeURIComponent(filename)}`, {
        method: 'PUT',
        headers: { ...fromSpa, 'content-type': 'application/octet-stream' },
        body: new Uint8Array(file),
      });
    const remove = (base: string) =>
      fetch(`${base}${lessonPath()}/video`, { method: 'DELETE', headers: fromSpa });
    const watch = (range?: string) =>
      fetch(`${asStudent}/me/lessons/${ids.lesson}/video`, range ? { headers: { range } } : {});
    const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());
    const errorCode = async (res: Response) =>
      ((await res.json()) as { error: { code: string } }).error.code;
    const json = async (url: string) =>
      (await (await fetch(url)).json()) as { video: Record<string, unknown> | null };

    await t.test('a teacher uploads; the student watches, whole or in ranges', async () => {
      // Over the 1 MiB limit of ordinary requests.
      const file = fakeMp4(3 * MIB);
      assert.equal((await json(`${asTeacher}${lessonPath()}`)).video, null);
      assert.equal((await json(`${asStudent}/me/lessons/${ids.lesson}`)).video, null);
      assert.equal((await watch()).status, 404);

      const name = '../../etc/पाठ <b>.mp4';
      const res = await upload(asTeacher, file, name);
      assert.equal(res.status, 200);
      const { video } = (await res.json()) as { video: Record<string, unknown> };
      assert.deepEqual(Object.keys(video).sort(), ['filename', 'id', 'sizeBytes', 'uploadedAt']);
      assert.deepEqual([video.filename, video.sizeBytes], [name, file.length]);
      assert.deepEqual((await json(`${asTeacher}${lessonPath()}`)).video, video);
      assert.deepEqual((await json(`${asStudent}/me/lessons/${ids.lesson}`)).video, {
        id: video.id,
        sizeBytes: file.length,
      });
      const [stored] = await readdir(videos.dir);
      assert.match(stored!, /^[0-9a-f-]{36}$/, 'nothing of the client’s name is on disk');

      const whole = await watch();
      assert.equal(whole.status, 200);
      assert.equal(whole.headers.get('content-type'), 'video/mp4');
      assert.equal(whole.headers.get('accept-ranges'), 'bytes');
      assert.equal(whole.headers.get('cache-control'), 'private, no-store');
      assert.equal(whole.headers.get('x-content-type-options'), 'nosniff');
      assert.ok((await bytes(whole)).equals(file));

      const part = await watch('bytes=2000000-2000099');
      assert.equal(part.status, 206);
      assert.equal(part.headers.get('content-range'), `bytes 2000000-2000099/${file.length}`);
      assert.equal(part.headers.get('content-length'), '100');
      assert.ok((await bytes(part)).equals(file.subarray(2000000, 2000100)));
      const beyond = await watch(`bytes=${file.length}-`);
      assert.equal(beyond.status, 416);
      assert.equal(beyond.headers.get('content-range'), `bytes */${file.length}`);

      const preview = await fetch(`${asTeacher}${lessonPath()}/video`);
      assert.ok((await bytes(preview)).equals(file), 'editors can play it too');
      assert.ok(!logs.join('').includes('पाठ'), 'the file name is not logged');
    });

    await t.test('access is checked again on every request', async () => {
      await upload(asTeacher, fakeMp4(1000));
      for (const [lose, regain] of [
        ["UPDATE enrollments SET status = 'suspended'", "UPDATE enrollments SET status = 'active'"],
        ["UPDATE courses SET status = 'draft'", "UPDATE courses SET status = 'published'"],
        ["UPDATE lessons SET status = 'draft'", "UPDATE lessons SET status = 'published'"],
      ] as const) {
        assert.equal((await watch('bytes=0-9')).status, 206);
        await db.pool.query(lose);
        assert.equal((await watch('bytes=10-19')).status, 404, lose);
        await db.pool.query(regain);
      }
    });

    await t.test('replacing and removing keep the row and delete the file', async () => {
      await upload(asTeacher, fakeMp4(1000));
      const before = await readdir(videos.dir);
      const webm = fakeWebm(2000);
      assert.equal((await upload(asAdmin, webm, 'new.webm')).status, 200);
      const after = await readdir(videos.dir);
      assert.equal(after.length, 1);
      assert.notDeepEqual(after, before);
      const res = await watch();
      assert.equal(res.headers.get('content-type'), 'video/webm');
      assert.ok((await bytes(res)).equals(webm));

      assert.equal((await remove(asTeacher)).status, 204);
      assert.deepEqual(await readdir(videos.dir), []);
      assert.equal((await watch()).status, 404);
      assert.equal((await remove(asTeacher)).status, 404);
      const { rows } = await db.pool.query(
        'SELECT count(*)::int AS n FROM lesson_videos WHERE deleted_at IS NOT NULL',
      );
      assert.equal(rows[0].n, 2);
    });

    await t.test('refused files change nothing', async () => {
      const good = fakeMp4(1000);
      await upload(asTeacher, good);
      const html = await upload(asTeacher, Buffer.from('<script>'.padEnd(2 * MIB)), 'fake.mp4');
      assert.equal(html.status, 415);
      assert.equal(await errorCode(html), 'UNSUPPORTED_VIDEO');
      const big = await upload(asTeacher, fakeMp4(5 * MIB + 1));
      assert.equal(big.status, 413);
      assert.deepEqual(((await big.json()) as { error: { details: unknown } }).error.details, {
        maxBytes: 5 * MIB,
      });
      assert.equal((await upload(asTeacher, Buffer.alloc(0))).status, 400);
      assert.equal((await upload(asTeacher, good, '')).status, 400);
      const asJson = await fetch(`${asTeacher}${lessonPath()}/video?filename=a.mp4`, {
        method: 'PUT',
        headers: { ...fromSpa, 'content-type': 'application/json' },
        body: '{}',
      });
      assert.equal(asJson.status, 400);
      assert.equal((await readdir(videos.dir)).length, 1);
      assert.ok((await bytes(await watch())).equals(good));
    });

    await t.test('a connection lost halfway leaves nothing behind', async () => {
      const { hostname, port } = new URL(asTeacher);
      const socket = connect(Number(port), hostname);
      const head = [
        `PUT /api/v1${lessonPath()}/video?filename=a.mp4 HTTP/1.1`,
        `Host: ${hostname}`,
        `Origin: ${fromSpa.origin}`,
        'Content-Type: application/octet-stream',
        'Content-Length: 100000',
      ].join('\r\n');
      socket.write(`${head}\r\n\r\n`);
      socket.write(fakeMp4(5000));
      const until = async (done: () => Promise<boolean>) => {
        for (let i = 0; i < 200 && !(await done()); i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.ok(await done());
      };
      await until(async () => (await readdir(videos.dir)).length === 1);
      socket.destroy();
      await until(async () => (await readdir(videos.dir)).length === 0);
      assert.equal((await json(`${asTeacher}${lessonPath()}`)).video, null);
    });

    await t.test('an assignment that ends during the upload is noticed', async () => {
      const save = videos.store.save.bind(videos.store);
      videos.store.save = async (...args) => {
        const saved = await save(...args);
        await db.pool.query('DELETE FROM course_teacher');
        return saved;
      };
      assert.equal((await upload(asTeacher, fakeMp4(1000))).status, 403);
      assert.deepEqual(await readdir(videos.dir), []);
    });

    await t.test('an archived course is read-only', async () => {
      await upload(asAdmin, fakeMp4(1000));
      await db.pool.query("UPDATE courses SET status = 'archived', archived_at = now()");
      assert.equal((await upload(asAdmin, fakeMp4(1000))).status, 409);
      assert.equal((await remove(asAdmin)).status, 409);
      assert.equal((await fetch(`${asAdmin}${lessonPath()}/video`)).status, 200);
    });

    await t.test('a file missing from the disk is a 404, and logged', async () => {
      await upload(asTeacher, fakeMp4(1000));
      const [key] = await readdir(videos.dir);
      await rm(join(videos.dir, key!));
      assert.equal((await watch()).status, 404);
      assert.ok(logs.some((line) => line.includes('video.file.missing')));
    });

    await t.test('uploads are rate limited', async () => {
      const statuses = new Set<number>();
      for (let i = 0; i < RATE_LIMITS.videoUpload.max; i += 1) {
        statuses.add((await upload(asTeacher, Buffer.from('no'))).status);
      }
      assert.deepEqual([...statuses], [415]);
      assert.equal((await upload(asTeacher, fakeMp4(100))).status, 429);
    });
  },
);
