/**
 * The enrollment authorization service (F-504) — the one place that decides
 * whether a student may see a course (invariant 3, Master Prompt §13).
 *
 * Every student-facing read of a course or anything inside it (syllabus,
 * lessons, videos, resources, live classes) must call
 * `canStudentAccessCourse` — or `requireStudentCourseAccess`, which turns a
 * deny into the response — and never re-implement the rule. Anything that
 * belongs to one lesson (its text, video, resources) must use the lesson
 * check (F-605: `canStudentAccessLesson` / `requireStudentLessonAccess`),
 * which finds the lesson's course and builds on this one.
 *
 * The chain, in order; the first failing link is the deny reason:
 *
 *   1. the user exists, isn't archived  → else USER_NOT_FOUND
 *   2. the user is `active`             → else USER_NOT_ACTIVE
 *   3. the user is a student            → else NOT_A_STUDENT
 *   4. a live enrollment exists         → else NOT_ENROLLED
 *   5. the enrollment is `active`       → else ENROLLMENT_NOT_ACTIVE
 *      (decision 2026-12-18: `completed` does not grant access either)
 *   6. the course exists                → else COURSE_NOT_FOUND
 *   7. the course is `published`        → else COURSE_NOT_PUBLISHED
 *
 * Facts are read in one query on every call: nothing is cached or kept in
 * the session, so suspending an enrollment or unpublishing a course takes
 * effect on the student's next request.
 *
 * The reason is for logs and tests, never for the client: a denied student
 * gets the same 404 as for a course that doesn't exist, so ids can't be used
 * to discover courses.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { NotFoundError } from '../../shared/errors.js';
import type { CourseStatus } from '../courses/courses.service.js';
import { VISIBLE_LESSON_STATUS, type LessonStatus } from '../lessons/lessons.service.js';
import type { Role, UserStatus } from '../users/users.model.js';
import type { EnrollmentStatus } from './enrollment.service.js';

/** The only enrollment status that grants access. */
export const ACCESS_ENROLLMENT_STATUS: EnrollmentStatus = 'active';
/** The only course status students can see. */
export const VISIBLE_COURSE_STATUS: CourseStatus = 'published';

export const COURSE_ACCESS_DENY_REASONS = [
  'USER_NOT_FOUND',
  'USER_NOT_ACTIVE',
  'NOT_A_STUDENT',
  'NOT_ENROLLED',
  'ENROLLMENT_NOT_ACTIVE',
  'COURSE_NOT_FOUND',
  'COURSE_NOT_PUBLISHED',
] as const;
export type CourseAccessDenyReason = (typeof COURSE_ACCESS_DENY_REASONS)[number];

export type CourseAccessDecision =
  { allowed: true } | { allowed: false; reason: CourseAccessDenyReason };

/** What the decision is made from. `null` = no such row. */
export interface CourseAccessFacts {
  user: { role: Role; status: UserStatus; archived: boolean } | null;
  enrollmentStatus: EnrollmentStatus | null;
  courseStatus: CourseStatus | null;
}

const deny = (reason: CourseAccessDenyReason): CourseAccessDecision => ({
  allowed: false,
  reason,
});

/** The rule itself, free of I/O so every branch is unit-tested. */
export function decideCourseAccess(facts: CourseAccessFacts): CourseAccessDecision {
  const { user, enrollmentStatus, courseStatus } = facts;
  if (!user || user.archived) return deny('USER_NOT_FOUND');
  if (user.status !== 'active') return deny('USER_NOT_ACTIVE');
  if (user.role !== 'student') return deny('NOT_A_STUDENT');
  if (enrollmentStatus === null) return deny('NOT_ENROLLED');
  if (enrollmentStatus !== ACCESS_ENROLLMENT_STATUS) return deny('ENROLLMENT_NOT_ACTIVE');
  if (courseStatus === null) return deny('COURSE_NOT_FOUND');
  if (courseStatus !== VISIBLE_COURSE_STATUS) return deny('COURSE_NOT_PUBLISHED');
  return { allowed: true };
}

/** Reads the facts for one student and course in a single query. */
export async function loadCourseAccessFacts(
  db: Pool | PoolClient,
  studentId: string,
  courseId: string,
): Promise<CourseAccessFacts> {
  const { rows } = await db.query<{
    role: Role | null;
    user_status: UserStatus | null;
    user_archived: boolean | null;
    enrollment_status: EnrollmentStatus | null;
    course_status: CourseStatus | null;
  }>(
    `SELECT u.role, u.status AS user_status, u.deleted_at IS NOT NULL AS user_archived,
            e.status AS enrollment_status, c.status AS course_status
       FROM (SELECT $1::uuid AS student_id, $2::uuid AS course_id) k
       LEFT JOIN users u ON u.id = k.student_id
       LEFT JOIN courses c ON c.id = k.course_id
       LEFT JOIN enrollments e
              ON e.student_id = k.student_id AND e.course_id = k.course_id
             AND e.deleted_at IS NULL`,
    [studentId, courseId],
  );
  const row = rows[0];
  return {
    user:
      row?.role && row.user_status
        ? { role: row.role, status: row.user_status, archived: row.user_archived === true }
        : null,
    enrollmentStatus: row?.enrollment_status ?? null,
    courseStatus: row?.course_status ?? null,
  };
}

/** Whether `studentId` may see `courseId` right now, and if not, why. */
export async function canStudentAccessCourse(
  db: Pool | PoolClient,
  studentId: string,
  courseId: string,
): Promise<CourseAccessDecision> {
  return decideCourseAccess(await loadCourseAccessFacts(db, studentId, courseId));
}

/**
 * For student-facing routes: resolves when access is allowed; otherwise logs
 * the reason (`access.course.denied`, ids only) and throws the same 404 a
 * missing course gets.
 */
export async function requireStudentCourseAccess(
  db: Pool | PoolClient,
  studentId: string,
  courseId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  const decision = await canStudentAccessCourse(db, studentId, courseId);
  if (decision.allowed) return;
  log.info(
    { event: 'access.course.denied', studentId, courseId, reason: decision.reason },
    'course access denied',
  );
  throw new NotFoundError('Course not found');
}

export type LessonAccessDenyReason =
  CourseAccessDenyReason | 'LESSON_NOT_FOUND' | 'LESSON_NOT_PUBLISHED';

export type LessonAccessDecision =
  { allowed: true } | { allowed: false; reason: LessonAccessDenyReason };

/**
 * Whether `studentId` may see `lessonId` right now, and if not, why (F-605):
 *
 *   1. the lesson, its chapter and its subject are live → else LESSON_NOT_FOUND
 *   2. the student may access the course they belong to → else that reason
 *   3. the lesson is `published`                        → else LESSON_NOT_PUBLISHED
 */
export async function canStudentAccessLesson(
  db: Pool | PoolClient,
  studentId: string,
  lessonId: string,
): Promise<LessonAccessDecision> {
  const { rows } = await db.query<{ course_id: string; status: LessonStatus }>(
    `SELECT s.course_id, l.status
       FROM lessons l
       JOIN chapters c ON c.id = l.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
      WHERE l.id = $1 AND l.deleted_at IS NULL`,
    [lessonId],
  );
  const lesson = rows[0];
  if (!lesson) return { allowed: false, reason: 'LESSON_NOT_FOUND' };
  const course = await canStudentAccessCourse(db, studentId, lesson.course_id);
  if (!course.allowed) return course;
  if (lesson.status !== VISIBLE_LESSON_STATUS) {
    return { allowed: false, reason: 'LESSON_NOT_PUBLISHED' };
  }
  return { allowed: true };
}

/**
 * `requireStudentCourseAccess` for one lesson: a deny is logged
 * (`access.lesson.denied`, ids only) and thrown as the same 404 a missing
 * lesson gets.
 */
export async function requireStudentLessonAccess(
  db: Pool | PoolClient,
  studentId: string,
  lessonId: string,
  log: FastifyBaseLogger,
): Promise<void> {
  const decision = await canStudentAccessLesson(db, studentId, lessonId);
  if (decision.allowed) return;
  log.info(
    { event: 'access.lesson.denied', studentId, lessonId, reason: decision.reason },
    'lesson access denied',
  );
  throw new NotFoundError('Lesson not found');
}

/** A course on the student's own list (F-504's first use; F-1101 builds on it). */
export interface StudentCourse {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  enrolledAt: string;
  /** The primary teacher's name, if the course has one. */
  teacherName: string | null;
}

/**
 * The courses `studentId` can open now: exactly those `decideCourseAccess`
 * allows (active enrollment, published course; the session middleware has
 * already required an active student). The filter uses the same two
 * constants as the decision, and a test checks the list against the decision
 * for every status combination.
 */
export async function listStudentCourses(
  db: Pool | PoolClient,
  studentId: string,
): Promise<StudentCourse[]> {
  const { rows } = await db.query<{
    id: string;
    title: string;
    slug: string;
    description: string | null;
    enrolled_at: Date;
    teacher_name: string | null;
  }>(
    `SELECT c.id, c.title, c.slug, c.description, e.enrolled_at,
            (SELECT u.full_name FROM course_teacher ct JOIN users u ON u.id = ct.teacher_id
              WHERE ct.course_id = c.id AND ct.is_primary AND u.deleted_at IS NULL) AS teacher_name
       FROM enrollments e
       JOIN courses c ON c.id = e.course_id
      WHERE e.student_id = $1 AND e.deleted_at IS NULL
        AND e.status = $2 AND c.status = $3
      ORDER BY lower(c.title), c.id`,
    [studentId, ACCESS_ENROLLMENT_STATUS, VISIBLE_COURSE_STATUS],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    slug: r.slug,
    description: r.description,
    enrolledAt: r.enrolled_at.toISOString(),
    teacherName: r.teacher_name,
  }));
}
