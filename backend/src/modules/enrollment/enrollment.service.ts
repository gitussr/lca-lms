/**
 * Enrolling a student in a course (F-501). The enrollment row is the one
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
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { ConflictError, EnrollmentExistsError, ValidationError } from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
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

async function fetchEnrollment(db: PoolClient, id: string): Promise<EnrollmentRow> {
  const { rows } = await db.query<EnrollmentRow>(
    `SELECT e.id, e.status, e.enrolled_at, e.created_at, e.updated_at,
            u.id AS student_id, u.full_name AS student_full_name, u.email AS student_email,
            u.status AS student_status,
            c.id AS course_id, c.title AS course_title, c.slug AS course_slug,
            c.status AS course_status
       FROM enrollments e
       JOIN users u ON u.id = e.student_id
       JOIN courses c ON c.id = e.course_id
      WHERE e.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('enrollments: inserted row not found');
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
