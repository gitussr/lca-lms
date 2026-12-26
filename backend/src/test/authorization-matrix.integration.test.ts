import assert from 'node:assert/strict';
import test from 'node:test';

import { buildApp } from '../app.js';
import { LoginThrottle } from '../modules/auth/login-throttle.js';
import { hashPassword } from '../modules/auth/password.js';
import {
  access,
  CALLERS,
  createWorld,
  databaseFingerprint,
  protectedIds,
  runAs,
  withUnknownIds,
  type Expected,
  type MatrixRequest,
  type World,
} from './authorization-matrix.js';
import { FakeCallServer } from './calls.js';
import { createTestDatabase, isServerReachable, maintenanceUrl, redactUrl } from './db.js';
import { MemoryCounterStore, MemorySessionStore } from './memory-stores.js';
import { createTestVideoStore, fakeMp4 } from './video.js';

/**
 * F-1304: every /api/v1 route, tried by every kind of caller, against a real
 * database. A route that isn't in `MATRIX` fails the first test. How to add
 * one: README.md in this folder.
 */

const PASSWORD = 'matrix lessons orange 42';
const NEW_PASSWORD = 'matrix chapters violet 77';

interface Entry {
  expect: Expected;
  request?: (world: World) => MatrixRequest;
}

const course = (w: World) => ({ params: { id: w.courseId } });
const inCourse = (w: World) => ({ params: { courseId: w.courseId } });
const inSubject = (w: World) => ({ params: { subjectId: w.subjectId } });
const inChapter = (w: World) => ({ params: { chapterId: w.chapterId } });
const oneSubject = (w: World) => ({ params: { courseId: w.courseId, subjectId: w.subjectId } });
const oneChapter = (w: World) => ({ params: { subjectId: w.subjectId, chapterId: w.chapterId } });
const oneLesson = (w: World) => ({ params: { chapterId: w.chapterId, lessonId: w.lessonId } });
const oneLiveClass = (w: World) => ({
  params: { courseId: w.courseId, liveClassId: w.liveClassId },
});
const oneCall = (w: World) => ({ params: { courseId: w.courseId, liveClassId: w.callId } });
const user = (who: 'student' | 'teacher') => (w: World) => ({ params: { id: w.users[who].id } });
const newAccount = (w: World) => ({
  payload: { email: `new-${w.unique}@example.test`, fullName: 'New Person' },
});

const MATRIX: Record<string, Entry> = {
  'GET /health': { expect: access.everyone() },
  'GET /health/ready': { expect: access.everyone() },

  // Sign-in
  'POST /auth/login': {
    expect: access.everyone(),
    request: (w) => ({ payload: { email: w.users.student.email, password: PASSWORD } }),
  },
  'POST /auth/logout': { expect: access.everyone(204) },
  'POST /auth/set-password': {
    expect: access.everyone(204),
    request: (w) => ({ payload: { token: w.passwordToken, newPassword: NEW_PASSWORD } }),
  },
  'GET /auth/me': { expect: access.signedIn() },
  'POST /auth/change-password': {
    expect: access.signedIn(204),
    request: () => ({ payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD } }),
  },

  // Accounts
  'GET /admin/students': { expect: access.adminOnly() },
  'POST /admin/students': { expect: access.adminOnly(201), request: newAccount },
  'GET /admin/students/:id': { expect: access.adminOnly(), request: user('student') },
  'PATCH /admin/students/:id': {
    expect: access.adminOnly(),
    request: (w) => ({ ...user('student')(w), payload: { fullName: 'Renamed' } }),
  },
  'POST /admin/students/:id/archive': { expect: access.adminOnly(), request: user('student') },
  'GET /admin/teachers': { expect: access.adminOnly() },
  'POST /admin/teachers': { expect: access.adminOnly(201), request: newAccount },
  'GET /admin/teachers/:id': { expect: access.adminOnly(), request: user('teacher') },
  'PATCH /admin/teachers/:id': {
    expect: access.adminOnly(),
    request: (w) => ({ ...user('teacher')(w), payload: { fullName: 'Renamed' } }),
  },
  'POST /admin/teachers/:id/archive': { expect: access.adminOnly(), request: user('teacher') },
  'PATCH /admin/users/:id/status': {
    expect: access.adminOnly(),
    request: (w) => ({ ...user('student')(w), payload: { status: 'inactive' } }),
  },
  'POST /admin/users/:id/password-link': {
    expect: access.adminOnly(201),
    request: user('student'),
  },
  'GET /me/profile': { expect: { ...access.signedIn(), admin: 403 } },
  'PATCH /me/profile': {
    expect: { ...access.signedIn(), admin: 403 },
    request: () => ({ payload: { fullName: 'Renamed' } }),
  },

  // Courses
  'GET /admin/courses': { expect: access.adminOnly() },
  'POST /admin/courses': {
    expect: access.adminOnly(201),
    request: (w) => ({ payload: { title: 'New course', slug: `new-${w.unique}` } }),
  },
  'GET /admin/courses/:id': { expect: access.adminOnly(), request: course },
  'PATCH /admin/courses/:id': {
    expect: access.adminOnly(),
    request: (w) => ({ ...course(w), payload: { title: 'Renamed' } }),
  },
  'POST /admin/courses/:id/publish': { expect: access.adminOnly(), request: course },
  'POST /admin/courses/:id/unpublish': { expect: access.adminOnly(), request: course },
  'POST /admin/courses/:id/archive': { expect: access.adminOnly(), request: course },
  'PUT /admin/courses/:id/teachers': {
    expect: access.adminOnly(),
    request: (w) => ({ ...course(w), payload: { teacherIds: [w.users.otherTeacher.id] } }),
  },

  // Enrollment
  'GET /admin/enrollments': { expect: access.adminOnly() },
  'POST /admin/enrollments': {
    expect: access.adminOnly(201),
    request: (w) => ({ payload: { studentId: w.users.otherStudent.id, courseId: w.courseId } }),
  },
  'PATCH /admin/enrollments/:id': {
    expect: access.adminOnly(),
    request: (w) => ({ params: { id: w.enrollmentId }, payload: { status: 'suspended' } }),
  },
  'GET /teacher/courses/:id/students': { expect: access.courseTeacher(), request: course },
  'GET /me/courses': { expect: access.students() },

  // Syllabus editing
  'GET /courses/:courseId/subjects': { expect: access.courseEditors(), request: inCourse },
  'POST /courses/:courseId/subjects': {
    expect: access.courseEditors(201),
    request: (w) => ({ ...inCourse(w), payload: { title: 'New subject' } }),
  },
  'PUT /courses/:courseId/subjects/order': {
    expect: access.courseEditors(),
    request: (w) => ({ ...inCourse(w), payload: { subjectIds: [w.subjectId] } }),
  },
  'PATCH /courses/:courseId/subjects/:subjectId': {
    expect: access.courseEditors(),
    request: (w) => ({ ...oneSubject(w), payload: { title: 'Renamed' } }),
  },
  'DELETE /courses/:courseId/subjects/:subjectId': {
    expect: access.courseEditors(204),
    request: oneSubject,
  },
  'GET /subjects/:subjectId/chapters': { expect: access.courseEditors(), request: inSubject },
  'POST /subjects/:subjectId/chapters': {
    expect: access.courseEditors(201),
    request: (w) => ({ ...inSubject(w), payload: { title: 'New chapter' } }),
  },
  'PUT /subjects/:subjectId/chapters/order': {
    expect: access.courseEditors(),
    request: (w) => ({ ...inSubject(w), payload: { chapterIds: [w.chapterId] } }),
  },
  'PATCH /subjects/:subjectId/chapters/:chapterId': {
    expect: access.courseEditors(),
    request: (w) => ({ ...oneChapter(w), payload: { title: 'Renamed' } }),
  },
  'DELETE /subjects/:subjectId/chapters/:chapterId': {
    expect: access.courseEditors(204),
    request: oneChapter,
  },
  'GET /chapters/:chapterId/lessons': { expect: access.courseEditors(), request: inChapter },
  'POST /chapters/:chapterId/lessons': {
    expect: access.courseEditors(201),
    request: (w) => ({ ...inChapter(w), payload: { title: 'New lesson' } }),
  },
  'PUT /chapters/:chapterId/lessons/order': {
    expect: access.courseEditors(),
    request: (w) => ({ ...inChapter(w), payload: { lessonIds: [w.lessonId] } }),
  },
  'GET /chapters/:chapterId/lessons/:lessonId': {
    expect: access.courseEditors(),
    request: oneLesson,
  },
  'PATCH /chapters/:chapterId/lessons/:lessonId': {
    expect: access.courseEditors(),
    request: (w) => ({ ...oneLesson(w), payload: { status: 'draft' } }),
  },
  'DELETE /chapters/:chapterId/lessons/:lessonId': {
    expect: access.courseEditors(204),
    request: oneLesson,
  },

  // Lesson video
  'PUT /chapters/:chapterId/lessons/:lessonId/video': {
    expect: access.courseEditors(),
    request: (w) => ({
      ...oneLesson(w),
      query: { filename: 'new.mp4' },
      headers: { 'content-type': 'application/octet-stream' },
      payload: fakeMp4(100),
    }),
  },
  'GET /chapters/:chapterId/lessons/:lessonId/video': {
    expect: access.courseEditors(),
    request: oneLesson,
  },
  'DELETE /chapters/:chapterId/lessons/:lessonId/video': {
    expect: access.courseEditors(204),
    request: oneLesson,
  },
  'GET /me/lessons/:lessonId/video': {
    expect: access.enrolledStudent(),
    request: (w) => ({ params: { lessonId: w.lessonId } }),
  },

  // Live classes
  'GET /courses/:courseId/live-classes': { expect: access.courseEditors(), request: inCourse },
  'POST /courses/:courseId/live-classes': {
    expect: access.courseEditors(201),
    request: (w) => ({
      ...inCourse(w),
      payload: {
        title: 'New class',
        startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        durationMinutes: 60,
        meetingUrl: 'https://meet.example/new',
      },
    }),
  },
  'PATCH /courses/:courseId/live-classes/:liveClassId': {
    expect: access.courseEditors(),
    request: (w) => ({ ...oneLiveClass(w), payload: { title: 'Renamed' } }),
  },
  'POST /courses/:courseId/live-classes/:liveClassId/cancel': {
    expect: access.courseEditors(),
    request: oneLiveClass,
  },
  'GET /me/live-classes': { expect: access.students() },
  'POST /courses/:courseId/live-classes/:liveClassId/join': {
    expect: access.courseEditors(),
    request: oneCall,
  },
  'POST /courses/:courseId/live-classes/:liveClassId/end': {
    expect: access.courseEditors(204),
    request: oneCall,
  },
  'PUT /courses/:courseId/live-classes/:liveClassId/speakers/:userId': {
    expect: access.courseEditors(204),
    request: (w) => ({
      params: { ...oneCall(w).params, userId: w.userId },
      payload: { allowed: true },
    }),
  },
  'POST /me/live-classes/:liveClassId/join': {
    expect: access.enrolledStudent(),
    request: (w) => ({ params: { liveClassId: w.callId } }),
  },
  'PUT /me/live-classes/:liveClassId/hand': {
    expect: access.enrolledStudent(204),
    request: (w) => ({ params: { liveClassId: w.callId }, payload: { raised: true } }),
  },

  // Student reading
  'GET /me/courses/:courseId/syllabus': { expect: access.enrolledStudent(), request: inCourse },
  'GET /me/lessons/:lessonId': {
    expect: access.enrolledStudent(),
    request: (w) => ({ params: { lessonId: w.lessonId } }),
  },

  // Dashboards
  'GET /me/dashboard': { expect: access.students() },
  'GET /teacher/dashboard': { expect: access.teachers() },
  'GET /admin/dashboard': { expect: access.adminOnly() },
};

// Before any test starts: building an app blocks long enough to time this check out.
const reachable = await isServerReachable();

test('every route is in the authorization matrix (F-1304)', async (t) => {
  const registered = new Set<string>();
  const app = await buildApp({
    onRoute: ({ method, url }) => {
      for (const m of [method].flat()) registered.add(`${m} ${url}`);
    },
  });
  t.after(() => app.close());

  // CORS preflight, answered by @fastify/cors for any path.
  registered.delete('OPTIONS *');
  const routes = [...registered].map((r) => {
    assert.match(r, / \/api\/v1\//, `${r} is outside /api/v1, where no access guard is enforced`);
    return r.replace(' /api/v1', ' ');
  });
  // Fastify adds a HEAD route to every GET, with the same guards and handler.
  const covered = routes.filter(
    (r) => !(r.startsWith('HEAD ') && routes.includes(r.replace('HEAD', 'GET'))),
  );
  const missing = covered.filter((r) => !(r in MATRIX));
  assert.deepEqual(missing, [], 'add these to MATRIX: see src/test/README.md');
  const stale = Object.keys(MATRIX).filter((r) => !covered.includes(r));
  assert.deepEqual(stale, [], 'in MATRIX but no longer registered');
});

test(
  'authorization matrix (F-1304)',
  { skip: reachable ? false : `no Postgres reachable at ${redactUrl(maintenanceUrl())}` },
  async (t) => {
    const db = await createTestDatabase();
    t.after(() => db.drop());
    const videos = await createTestVideoStore();
    t.after(videos.cleanUp);
    const app = await buildApp({
      services: {
        pool: db.pool,
        sessions: new MemorySessionStore(),
        loginThrottle: new LoginThrottle(new MemoryCounterStore()),
        videoStore: videos.store,
        calls: new FakeCallServer(),
        pingRedis: async () => {},
      },
    });
    t.after(() => app.close());
    const passwordHash = await hashPassword(PASSWORD);
    const world = () => createWorld(db.pool, passwordHash, videos.dir);

    for (const [route, { expect, request = () => ({}) }] of Object.entries(MATRIX)) {
      await t.test(route, async () => {
        const w = await world();
        const before = await databaseFingerprint(db.pool);
        for (const caller of CALLERS.filter((c) => expect[c] >= 400)) {
          const res = await runAs(app, caller, w, route, request(w));
          assert.equal(res.statusCode, expect[caller], `${caller}: ${res.body}`);
          for (const id of protectedIds(w)) {
            assert.ok(!res.body.includes(id), `${caller}: the refusal names ${id}`);
          }
          // The refusal must not tell a real id from a made-up one.
          const unknown = await runAs(app, caller, w, route, withUnknownIds(request(w)));
          assert.equal(unknown.statusCode, res.statusCode, `${caller}, unknown ids`);
          assert.deepEqual(unknown.json().error, res.json().error, `${caller}, unknown ids`);
        }
        assert.deepEqual(await databaseFingerprint(db.pool), before, 'a refused call wrote data');

        for (const caller of CALLERS.filter((c) => expect[c] < 400)) {
          // A world each: the call may delete or archive what the next one needs.
          const own = await world();
          const res = await runAs(app, caller, own, route, request(own));
          assert.equal(res.statusCode, expect[caller], `${caller}: ${res.body}`);
          // Signing in as `student` rightly returns that student.
          if (caller.startsWith('other') && route !== 'POST /auth/login') {
            for (const id of protectedIds(own)) {
              assert.ok(!res.body.includes(id), `${caller} was sent someone else's ${id}`);
            }
          }
        }
      });
    }

    await t.test('a parent of your own never opens a child of someone else', async () => {
      const w = await world();
      const before = await databaseFingerprint(db.pool);
      const nested = Object.entries(MATRIX).filter(([route]) => route.split(':').length > 2);
      assert.ok(nested.length > 0);
      for (const [route, { request }] of nested) {
        const own = request!(w);
        const child = Object.keys(own.params!).at(-1)!;
        const foreign = (w.other as unknown as Record<string, string | undefined>)[child];
        assert.ok(foreign, `${route}: add ${child} to CourseTree`);
        const params = { ...own.params, [child]: foreign };
        for (const caller of ['teacher', 'admin'] as const) {
          const res = await runAs(app, caller, w, route, { ...own, params });
          assert.equal(res.statusCode, 404, `${route} as ${caller}: ${res.body}`);
        }
      }
      assert.deepEqual(await databaseFingerprint(db.pool), before);
    });

    await t.test('reordering refuses ids from someone else’s course', async () => {
      const w = await world();
      const before = await databaseFingerprint(db.pool);
      for (const [route, field, child] of [
        ['PUT /courses/:courseId/subjects/order', 'subjectIds', 'subjectId'],
        ['PUT /subjects/:subjectId/chapters/order', 'chapterIds', 'chapterId'],
        ['PUT /chapters/:chapterId/lessons/order', 'lessonIds', 'lessonId'],
      ] as const) {
        for (const ids of [[w.other[child]], [w[child], w.other[child]]]) {
          const res = await runAs(app, 'teacher', w, route, {
            ...MATRIX[route]!.request!(w),
            payload: { [field]: ids },
          });
          assert.equal(res.statusCode, 400, `${route}: ${res.body}`);
        }
      }
      assert.deepEqual(await databaseFingerprint(db.pool), before);
    });
  },
);
