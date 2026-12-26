/**
 * Helpers for the authorization matrix (F-1304): six callers, a world of data
 * they do or don't have a claim on, and `runAs` to send a request as one of
 * them. The matrix itself is `authorization-matrix.integration.test.ts`; how
 * to add an endpoint is in this folder's README.
 *
 * Callers use real sessions (cookie → session store → users row), not
 * `actAs`, so the whole authentication path is part of every check.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';

import { sessionCookieName } from '../modules/auth/session.cookie.js';
import { hashToken } from '../modules/auth/set-password.service.js';
import type { UserRole } from '../shared/auth-context.js';
import { fromSpa } from './http.js';

/**
 * - `student` is enrolled in `world.course`, `teacher` is assigned to it.
 * - `otherStudent` and `otherTeacher` have the same roles, but only a claim on
 *   `world.other.course`: they stand for "someone else, changing an ID".
 */
export const CALLERS = [
  'anonymous',
  'student',
  'otherStudent',
  'teacher',
  'otherTeacher',
  'admin',
] as const;
export type Caller = (typeof CALLERS)[number];
type SignedIn = Exclude<Caller, 'anonymous'>;

const ROLE: Record<SignedIn, UserRole> = {
  student: 'student',
  otherStudent: 'student',
  teacher: 'teacher',
  otherTeacher: 'teacher',
  admin: 'admin',
};

export interface CourseTree {
  courseId: string;
  subjectId: string;
  chapterId: string;
  /** Published. */
  lessonId: string;
  enrollmentId: string;
  /** On now, so its students are given the meeting link. */
  liveClassId: string;
  /** The lesson's video. */
  videoId: string;
  /** On now and held in the LMS. */
  callId: string;
  /** The course's student. */
  userId: string;
}

export interface World extends CourseTree {
  users: Record<SignedIn, { id: string; email: string }>;
  /** Someone else's published course, with the same shape. */
  other: CourseTree;
  /** An unused set-password token for `student`. */
  passwordToken: string;
  /** Unique per world, for slugs and emails in request bodies. */
  unique: string;
}

/** Every world has its own rows, so worlds can share one database. */
export async function createWorld(
  pool: Pool,
  passwordHash: string,
  videoDir: string,
): Promise<World> {
  const unique = randomBytes(6).toString('hex');
  const user = (caller: SignedIn) => ({
    id: randomUUID(),
    email: `${caller.toLowerCase()}-${unique}@example.test`,
  });
  const users = {
    student: user('student'),
    otherStudent: user('otherStudent'),
    teacher: user('teacher'),
    otherTeacher: user('otherTeacher'),
    admin: user('admin'),
  };
  const tree = (student: 'student' | 'otherStudent'): CourseTree => ({
    courseId: randomUUID(),
    subjectId: randomUUID(),
    chapterId: randomUUID(),
    lessonId: randomUUID(),
    enrollmentId: randomUUID(),
    liveClassId: randomUUID(),
    videoId: randomUUID(),
    callId: randomUUID(),
    userId: users[student].id,
  });
  const own = tree('student');
  const other = tree('otherStudent');
  const passwordToken = randomBytes(32).toString('base64url');
  const admin = users.admin.id;

  // One INSERT per table, not per row: the matrix builds over a hundred worlds.
  const insert = async (table: string, rows: Record<string, unknown>[]): Promise<void> => {
    const columns = Object.keys(rows[0]!);
    const tuples = rows.map((_row, r) => {
      const first = r * columns.length + 1;
      return `(${columns.map((_column, c) => `$${first + c}`).join(', ')})`;
    });
    await pool.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}`,
      rows.flatMap((row) => columns.map((column) => row[column])),
    );
  };

  const everyone = Object.keys(users) as SignedIn[];
  await insert(
    'users',
    everyone.map((caller) => ({
      ...users[caller],
      full_name: `Test ${caller}`,
      password_hash: passwordHash,
      role: ROLE[caller],
      status: 'active',
    })),
  );
  const profiles = (role: UserRole) =>
    everyone.filter((c) => ROLE[c] === role).map((c) => ({ user_id: users[c].id }));
  await insert('student_profiles', profiles('student'));
  await insert('teacher_profiles', profiles('teacher'));

  const trees = [
    { ...own, name: 'own', student: users.student.id, teacher: users.teacher.id },
    { ...other, name: 'other', student: users.otherStudent.id, teacher: users.otherTeacher.id },
  ];
  await insert(
    'courses',
    trees.map((t) => ({
      id: t.courseId,
      title: t.name,
      slug: `${t.name}-${unique}`,
      status: 'published',
      created_by: admin,
    })),
  );
  await insert(
    'course_teacher',
    trees.map((t) => ({
      course_id: t.courseId,
      teacher_id: t.teacher,
      is_primary: true,
      assigned_by: admin,
    })),
  );
  await insert(
    'enrollments',
    trees.map((t) => ({
      id: t.enrollmentId,
      student_id: t.student,
      course_id: t.courseId,
      enrolled_by: admin,
    })),
  );
  await insert(
    'subjects',
    trees.map((t) => ({ id: t.subjectId, course_id: t.courseId, title: 'Subject', position: 1 })),
  );
  await insert(
    'chapters',
    trees.map((t) => ({ id: t.chapterId, subject_id: t.subjectId, title: 'Chapter', position: 1 })),
  );
  await insert(
    'lessons',
    trees.map((t) => ({
      id: t.lessonId,
      chapter_id: t.chapterId,
      title: 'Lesson',
      body: 'Text',
      status: 'published',
      position: 1,
    })),
  );
  await insert(
    'live_classes',
    trees.flatMap((t) =>
      [t.liveClassId, t.callId].map((id) => ({
        id,
        course_id: t.courseId,
        lesson_id: t.lessonId,
        host_id: t.teacher,
        title: 'Live class',
        starts_at: new Date(Date.now() - 60 * 1000),
        ends_at: new Date(Date.now() + 60 * 60 * 1000),
        meeting_url: id === t.callId ? null : `https://meet.example/${id}`,
        created_by: admin,
      })),
    ),
  );
  await insert(
    'lesson_videos',
    trees.map((t) => ({
      id: t.videoId,
      lesson_id: t.lessonId,
      // The file's name on disk. Any generated id will do, so this row's own.
      storage_key: t.videoId,
      original_filename: 'lesson.mp4',
      content_type: 'video/mp4',
      size_bytes: 5,
      uploaded_by: t.teacher,
    })),
  );
  await Promise.all(trees.map((t) => writeFile(join(videoDir, t.videoId), 'video')));
  await insert('password_set_tokens', [
    {
      user_id: users.student.id,
      token_hash: hashToken(passwordToken),
      created_by: admin,
      expires_at: new Date(Date.now() + 60 * 60 * 1000),
    },
  ]);
  return { ...own, users, other, passwordToken, unique };
}

/** Ids that belong to `student`, `teacher` or their course: nothing an "other" caller may see. */
export function protectedIds(world: World): string[] {
  return [
    world.users.student.id,
    world.users.teacher.id,
    world.courseId,
    world.subjectId,
    world.chapterId,
    world.lessonId,
    world.enrollmentId,
    world.liveClassId,
    world.videoId,
    world.callId,
  ];
}

export interface MatrixRequest {
  /** Values for the `:params` in the route's URL. */
  params?: Record<string, string>;
  payload?: object;
  query?: Record<string, string>;
  headers?: Record<string, string>;
}

let nextAddress = 0;

/** Sends `route` (`'GET /me/courses/:courseId/syllabus'`, without /api/v1) as `caller`. */
export async function runAs(
  app: FastifyInstance,
  caller: Caller,
  world: World,
  route: string,
  request: MatrixRequest = {},
): Promise<LightMyRequestResponse> {
  const [method, path] = route.split(' ') as ['GET', string];
  const url = path.replace(/:(\w+)/g, (_match, name: string) => {
    const value = request.params?.[name];
    if (value === undefined) throw new Error(`${route}: no value for :${name}`);
    return value;
  });
  const headers: Record<string, string> = { ...fromSpa, ...request.headers };
  if (caller !== 'anonymous') {
    const session = await app.services.sessions.create({
      userId: world.users[caller].id,
      role: ROLE[caller],
    });
    headers.cookie = `${sessionCookieName()}=${session.id}`;
  }
  // An address of its own per request, so per-IP rate limits never interfere.
  nextAddress += 1;
  const remoteAddress = `10.0.${nextAddress >> 8}.${nextAddress & 255}`;
  return app.inject({
    method,
    url: `/api/v1${url}`,
    headers,
    remoteAddress,
    ...(request.query ? { query: request.query } : {}),
    ...(request.payload ? { payload: request.payload } : {}),
  });
}

/** The same request with every id in the URL replaced by one that doesn't exist. */
export function withUnknownIds(request: MatrixRequest): MatrixRequest {
  return {
    ...request,
    params: Object.fromEntries(Object.keys(request.params ?? {}).map((k) => [k, randomUUID()])),
  };
}

/** A fingerprint of every row in the database, to show that a request changed nothing. */
export async function databaseFingerprint(pool: Pool): Promise<Record<string, string>> {
  const { rows } = await pool.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
  );
  const hashes = await pool.query<{ name: string; hash: string }>(
    rows
      .map(
        ({ table_name: name }) =>
          `SELECT '${name}' AS name,
                  md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS hash
             FROM "${name}" t`,
      )
      .join(' UNION ALL '),
  );
  return Object.fromEntries(hashes.rows.map((r) => [r.name, r.hash]));
}

export type Expected = Record<Caller, number>;

/** Who may call what. `ok` is the success status; the rest is refused. */
export const access = {
  /** No session needed. */
  everyone: (ok = 200): Expected => ({
    anonymous: ok,
    student: ok,
    otherStudent: ok,
    teacher: ok,
    otherTeacher: ok,
    admin: ok,
  }),
  /** Any signed-in user, for their own data. */
  signedIn: (ok = 200): Expected => ({ ...access.everyone(ok), anonymous: 401 }),
  adminOnly: (ok = 200): Expected => ({
    ...access.nobody(),
    admin: ok,
  }),
  /** An admin, or the teacher assigned to the course (invariant 6). */
  courseEditors: (ok = 200): Expected => ({ ...access.nobody(), teacher: ok, admin: ok }),
  /** Only the teacher assigned to the course. */
  courseTeacher: (ok = 200): Expected => ({ ...access.nobody(), teacher: ok }),
  /** Only a student enrolled in the course; for another student it doesn't exist. */
  enrolledStudent: (ok = 200): Expected => ({
    ...access.nobody(),
    student: ok,
    otherStudent: 404,
  }),
  /** Every student, each for their own data. */
  students: (ok = 200): Expected => ({ ...access.nobody(), student: ok, otherStudent: ok }),
  /** Every teacher, each for their own data. */
  teachers: (ok = 200): Expected => ({ ...access.nobody(), teacher: ok, otherTeacher: ok }),
  nobody: (): Expected => ({
    anonymous: 401,
    student: 403,
    otherStudent: 403,
    teacher: 403,
    otherTeacher: 403,
    admin: 403,
  }),
};
