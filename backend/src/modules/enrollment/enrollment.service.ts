/**
 * Enrolling a student in a course (F-501), changing an enrollment's status
 * (F-502) and listing enrollments (F-503). The enrollment row is the one
 * authoritative grant of a student's access to a course (invariant 3);
 * F-504's `canStudentAccessCourse` is what reads it.
 *
 * - Enrollable student: any student who isn't archived or `inactive`.
 *   `pending` students are allowed — they can't sign in yet, so the row
 *   grants nothing until they set a password. Unknown ids, teachers, admins,
 *   archived and inactive students all get a 400 field error on `studentId`.
 * - Course: draft or published. Draft enrollments let the roster be set up
 *   before launch; students still see nothing until it is published (F-504).
 *   An unknown course → 400 field error on `courseId`; archived → 409.
 * - One enrollment per student and course, whatever its status → 409
 *   `ENROLLMENT_EXISTS`. Reactivating a withdrawn or suspended one is a
 *   status change (F-502).
 * - New enrollments are `active`. Logged as `admin.enrollment.created`
 *   (ids only) until F-1201's audit table.
 *
 * Status changes (F-502):
 * - Any status → any other. Only `active` grants access (F-504), so
 *   suspending or withdrawing ends it on the student's next request.
 *   "Unenroll" is `withdrawn`; there is no delete — the row, and with it the
 *   student's progress, is kept (invariant 9), and setting `active` again
 *   re-enrolls them.
 * - Back to `active` follows the enroll rules: an inactive or archived
 *   student → 400 on `status`. Taking access away is never blocked.
 * - An archived course is read-only → 409. Unknown or soft-deleted
 *   enrollment → 404.
 * - The same status again changes and logs nothing. A change is logged as
 *   `admin.enrollment.status_changed` with `from` / `to`.
 *
 * Lists (F-503):
 * - Admin: every live enrollment, filterable by course, student and status,
 *   by student name, paginated.
 * - Teacher roster: only for a course the teacher is assigned to and that
 *   isn't archived — anything else is 403, whether or not the course exists
 *   (invariant 6). Least privilege (decision 2026-12-18): name, status and
 *   enrolled date only, no email or phone. Withdrawn students are left out
 *   unless asked for with `status=withdrawn`.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import {
  ConflictError,
  EnrollmentExistsError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import { inTransaction, type Page } from '../../shared/sql.js';
import { isTeacherAssigned } from '../courses/course-teachers.service.js';
import type { CourseStatus } from '../courses/courses.service.js';
import type { UserStatus } from '../users/users.model.js';

export const ENROLLMENT_STATUSES = ['active', 'suspended', 'completed', 'withdrawn'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  enrolledAt: string;
  createdAt: string;
  updatedAt: string;
  student: { id: string; fullName: string; email: string; status: UserStatus };
  course: { id: string; title: string; slug: string; status: CourseStatus };
}

export interface EnrollInput {
  studentId: string;
  courseId: string;
}

export interface EnrollmentDeps {
  pool: Pool;
  log: FastifyBaseLogger;
}

interface EnrollmentRow {
  id: string;
  status: EnrollmentStatus;
  enrolled_at: Date;
  created_at: Date;
  updated_at: Date;
  student_id: string;
  student_full_name: string;
  student_email: string;
  student_status: UserStatus;
  course_id: string;
  course_title: string;
  course_slug: string;
  course_status: CourseStatus;
}

/** Allow-list serializer: nothing else from the row can leave. */
function toEnrollment(row: EnrollmentRow): Enrollment {
  return {
    id: row.id,
    status: row.status,
    enrolledAt: row.enrolled_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    student: {
      id: row.student_id,
      fullName: row.student_full_name,
      email: row.student_email,
      status: row.student_status,
    },
    course: {
      id: row.course_id,
      title: row.course_title,
      slug: row.course_slug,
      status: row.course_status,
    },
  };
}

const ENROLLMENT_SELECT = `SELECT e.id, e.status, e.enrolled_at, e.created_at, e.updated_at,
            u.id AS student_id, u.full_name AS student_full_name, u.email AS student_email,
            u.status AS student_status,
            c.id AS course_id, c.title AS course_title, c.slug AS course_slug,
            c.status AS course_status
       FROM enrollments e
       JOIN users u ON u.id = e.student_id
       JOIN courses c ON c.id = e.course_id`;

async function fetchEnrollment(db: PoolClient, id: string): Promise<EnrollmentRow> {
  const { rows } = await db.query<EnrollmentRow>(
    `${ENROLLMENT_SELECT}
      WHERE e.id = $1 AND e.deleted_at IS NULL`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError('Enrollment not found');
  return row;
}

function isDuplicate(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'enrollments_student_course_key';
}

export async function enrollStudent(
  input: EnrollInput,
  actorId: string,
  { pool, log }: EnrollmentDeps,
): Promise<Enrollment> {
  const enrollment = await inTransaction(pool, async (client) => {
    // FOR SHARE on both rows: neither the course can be archived nor the
    // student deactivated or archived between these checks and the insert.
    const { rows: courses } = await client.query<{ status: CourseStatus }>(
      'SELECT status FROM courses WHERE id = $1 FOR SHARE',
      [input.courseId],
    );
    const course = courses[0];
    if (!course) {
      throw new ValidationError([
        { location: 'body', path: 'courseId', message: 'is not a course' },
      ]);
    }
    if (course.status === 'archived') {
      throw new ConflictError('Archived courses cannot take new enrollments');
    }

    const { rows: students } = await client.query<{ status: UserStatus }>(
      `SELECT status FROM users
        WHERE id = $1 AND role = 'student' AND deleted_at IS NULL
        FOR SHARE`,
      [input.studentId],
    );
    const student = students[0];
    if (!student) {
      throw new ValidationError([
        { location: 'body', path: 'studentId', message: 'is not a student who can be enrolled' },
      ]);
    }
    if (student.status === 'inactive') {
      throw new ValidationError([
        {
          location: 'body',
          path: 'studentId',
          message: 'is inactive; reactivate the account first',
        },
      ]);
    }

    let id: string;
    try {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO enrollments (student_id, course_id, enrolled_by)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [input.studentId, input.courseId, actorId],
      );
      id = rows[0]!.id;
    } catch (err) {
      if (isDuplicate(err)) throw new EnrollmentExistsError();
      throw err;
    }
    return toEnrollment(await fetchEnrollment(client, id));
  });

  log.info(
    {
      event: 'admin.enrollment.created',
      actorId,
      enrollmentId: enrollment.id,
      studentId: enrollment.student.id,
      courseId: enrollment.course.id,
    },
    'student enrolled',
  );
  return enrollment;
}

export async function setEnrollmentStatus(
  id: string,
  to: EnrollmentStatus,
  actorId: string,
  { pool, log }: EnrollmentDeps,
): Promise<Enrollment> {
  const { enrollment, from } = await inTransaction(pool, async (client) => {
    // The enrollment row lock serializes concurrent changes; the course and
    // student are held FOR SHARE so neither can be archived (or the student
    // deactivated) between the checks and the update.
    const { rows } = await client.query<{
      status: EnrollmentStatus;
      student_id: string;
      course_status: CourseStatus;
    }>(
      `SELECT e.status, e.student_id, c.status AS course_status
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
        WHERE e.id = $1 AND e.deleted_at IS NULL
          FOR NO KEY UPDATE OF e
          FOR SHARE OF c`,
      [id],
    );
    const current = rows[0];
    if (!current) throw new NotFoundError('Enrollment not found');
    if (current.course_status === 'archived') {
      throw new ConflictError('Enrollments in an archived course cannot be changed');
    }
    if (current.status === to) {
      return { enrollment: toEnrollment(await fetchEnrollment(client, id)), from: null };
    }

    if (to === 'active') {
      const { rows: students } = await client.query<{
        status: UserStatus;
        deleted_at: Date | null;
      }>('SELECT status, deleted_at FROM users WHERE id = $1 FOR SHARE', [current.student_id]);
      const student = students[0];
      const reason =
        !student || student.deleted_at !== null
          ? "cannot be active: the student's account is archived"
          : student.status === 'inactive'
            ? "cannot be active: the student's account is inactive; reactivate it first"
            : null;
      if (reason)
        throw new ValidationError([{ location: 'body', path: 'status', message: reason }]);
    }

    await client.query('UPDATE enrollments SET status = $2 WHERE id = $1', [id, to]);
    return { enrollment: toEnrollment(await fetchEnrollment(client, id)), from: current.status };
  });

  if (from !== null) {
    log.info(
      {
        event: 'admin.enrollment.status_changed',
        actorId,
        enrollmentId: enrollment.id,
        studentId: enrollment.student.id,
        courseId: enrollment.course.id,
        from,
        to,
      },
      'enrollment status changed',
    );
  }
  return enrollment;
}

export interface EnrollmentListQuery {
  courseId?: string;
  studentId?: string;
  status?: EnrollmentStatus;
  page: number;
  pageSize: number;
}

/** Admin: live enrollments, any course, by student name then course title. */
export async function listEnrollments(
  query: EnrollmentListQuery,
  { pool }: Pick<EnrollmentDeps, 'pool'>,
): Promise<Page<Enrollment>> {
  const where = ['e.deleted_at IS NULL'];
  const params: unknown[] = [];
  for (const [column, value] of [
    ['e.course_id', query.courseId],
    ['e.student_id', query.studentId],
    ['e.status', query.status],
  ] as const) {
    if (value === undefined) continue;
    params.push(value);
    where.push(`${column} = $${params.length}`);
  }
  const filter = `WHERE ${where.join(' AND ')}`;
  const [{ rows: countRows }, { rows }] = await Promise.all([
    pool.query<{ total: string }>(`SELECT count(*) AS total FROM enrollments e ${filter}`, params),
    pool.query<EnrollmentRow>(
      `${ENROLLMENT_SELECT} ${filter}
       ORDER BY lower(u.full_name), lower(c.title), e.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    ),
  ]);
  return {
    items: rows.map(toEnrollment),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(countRows[0]?.total ?? 0),
  };
}

/** One student on a teacher's roster: deliberately no email, phone or ids of the user. */
export interface RosterEntry {
  enrollmentId: string;
  fullName: string;
  status: EnrollmentStatus;
  enrolledAt: string;
}

export interface CourseRoster extends Page<RosterEntry> {
  course: { id: string; title: string };
}

export interface RosterQuery {
  status?: EnrollmentStatus;
  page: number;
  pageSize: number;
}

/** Teacher: the students of a course they are assigned to (invariant 6). */
export async function listCourseRoster(
  courseId: string,
  teacherId: string,
  query: RosterQuery,
  { pool, log }: EnrollmentDeps,
): Promise<CourseRoster> {
  const { rows: courses } = await pool.query<{ title: string; status: CourseStatus }>(
    'SELECT title, status FROM courses WHERE id = $1',
    [courseId],
  );
  const course = courses[0];
  if (
    !course ||
    course.status === 'archived' ||
    !(await isTeacherAssigned(pool, teacherId, courseId))
  ) {
    log.info({ event: 'access.roster.denied', teacherId, courseId }, 'course roster denied');
    throw new ForbiddenError('You are not assigned to this course');
  }

  const params: unknown[] = [courseId];
  let statusFilter = `AND e.status <> 'withdrawn'`;
  if (query.status) {
    params.push(query.status);
    statusFilter = `AND e.status = $2`;
  }
  const from = `FROM enrollments e JOIN users u ON u.id = e.student_id
     WHERE e.course_id = $1 AND e.deleted_at IS NULL AND u.deleted_at IS NULL ${statusFilter}`;
  const [{ rows: countRows }, { rows }] = await Promise.all([
    pool.query<{ total: string }>(`SELECT count(*) AS total ${from}`, params),
    pool.query<{ id: string; full_name: string; status: EnrollmentStatus; enrolled_at: Date }>(
      `SELECT e.id, u.full_name, e.status, e.enrolled_at ${from}
       ORDER BY lower(u.full_name), e.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    ),
  ]);
  return {
    course: { id: courseId, title: course.title },
    items: rows.map((r) => ({
      enrollmentId: r.id,
      fullName: r.full_name,
      status: r.status,
      enrolledAt: r.enrolled_at.toISOString(),
    })),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(countRows[0]?.total ?? 0),
  };
}
