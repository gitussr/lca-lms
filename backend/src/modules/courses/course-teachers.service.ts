/**
 * Which teachers are assigned to a course (F-302, D3).
 *
 * - Set → replaces the whole list. Anyone left out is unassigned: their row
 *   is deleted. A non-empty list always has exactly one primary teacher —
 *   `primaryTeacherId`, or the first in the list when it is omitted.
 * - Assignable: any teacher who isn't archived. `pending` and `inactive`
 *   teachers are allowed — they can't sign in, and a course may be set up
 *   before its teacher is. Students, admins, unknown and archived ids all get
 *   the same 400 field error.
 * - An archived course is read-only → 409.
 * - Sending the current list again changes (and logs) nothing.
 *
 * `listAssignedCourses` is the teacher's own list for their profile (F-204).
 *
 * `isTeacherAssigned` is the check that teacher content routes (F-601 on)
 * build on. It reads the table on every call — never cached, never stored in
 * the session — so unassigning takes effect on the teacher's next request.
 */
import type { Pool, PoolClient } from 'pg';

import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import {
  fetchCourse,
  toCourse,
  type Course,
  type CourseDeps,
  type CourseStatus,
} from './courses.service.js';

export interface CourseTeachersInput {
  teacherIds: string[];
  primaryTeacherId?: string | null;
}

/** Field errors for every id that isn't an assignable teacher. */
async function checkAssignable(client: PoolClient, teacherIds: string[]): Promise<void> {
  // FOR SHARE: a teacher can't be archived between this check and the insert.
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM users
      WHERE id = ANY($1::uuid[]) AND role = 'teacher' AND deleted_at IS NULL
      ORDER BY id
      FOR SHARE`,
    [teacherIds],
  );
  const assignable = new Set(rows.map((r) => r.id));
  const fields = teacherIds.flatMap((id, i) =>
    assignable.has(id)
      ? []
      : [
          {
            location: 'body' as const,
            path: `teacherIds.${i}`,
            message: 'is not a teacher who can be assigned',
          },
        ],
  );
  if (fields.length > 0) throw new ValidationError(fields);
}

export async function setCourseTeachers(
  courseId: string,
  input: CourseTeachersInput,
  actorId: string,
  { pool, log }: CourseDeps,
): Promise<Course> {
  // Postgres prints UUIDs in lower case; compare like with like.
  const teacherIds = input.teacherIds.map((id) => id.toLowerCase());
  if (new Set(teacherIds).size !== teacherIds.length) {
    throw new ValidationError([
      { location: 'body', path: 'teacherIds', message: 'must not contain duplicates' },
    ]);
  }
  const primaryId = input.primaryTeacherId?.toLowerCase() ?? teacherIds[0] ?? null;
  if (primaryId !== null && !teacherIds.includes(primaryId)) {
    throw new ValidationError([
      { location: 'body', path: 'primaryTeacherId', message: 'must be one of teacherIds' },
    ]);
  }

  const { course, change } = await inTransaction(pool, async (client) => {
    // The course row lock serializes concurrent changes to its teachers.
    const current = await fetchCourse(client, courseId, true);
    if (!current) throw new NotFoundError('Course not found');
    if (current.status === 'archived') {
      throw new ConflictError('Archived courses cannot be edited');
    }
    await checkAssignable(client, teacherIds);

    const { rows: before } = await client.query<{ teacher_id: string; is_primary: boolean }>(
      'SELECT teacher_id, is_primary FROM course_teacher WHERE course_id = $1',
      [courseId],
    );
    const beforeIds = before.map((r) => r.teacher_id);
    const added = teacherIds.filter((id) => !beforeIds.includes(id));
    const removed = beforeIds.filter((id) => !teacherIds.includes(id));
    const primaryBefore = before.find((r) => r.is_primary)?.teacher_id ?? null;
    const changed = added.length > 0 || removed.length > 0 || primaryBefore !== primaryId;

    if (changed) {
      await client.query(
        'DELETE FROM course_teacher WHERE course_id = $1 AND NOT (teacher_id = ANY($2::uuid[]))',
        [courseId, teacherIds],
      );
      // Clear the old primary first: the unique index allows one at a time.
      await client.query(
        `UPDATE course_teacher SET is_primary = false
          WHERE course_id = $1 AND is_primary AND teacher_id IS DISTINCT FROM $2::uuid`,
        [courseId, primaryId],
      );
      await client.query(
        `INSERT INTO course_teacher (course_id, teacher_id, is_primary, assigned_by)
         SELECT $1, t.id, t.id = $3::uuid, $4
           FROM unnest($2::uuid[]) AS t (id)
         ON CONFLICT (course_id, teacher_id)
         DO UPDATE SET is_primary = EXCLUDED.is_primary
          WHERE course_teacher.is_primary <> EXCLUDED.is_primary`,
        [courseId, teacherIds, primaryId, actorId],
      );
    }
    const after = await fetchCourse(client, courseId);
    if (!after) throw new NotFoundError('Course not found');
    return { course: toCourse(after), change: changed ? { added, removed } : null };
  });

  if (change) {
    log.info(
      {
        event: 'admin.course.teachers_changed',
        actorId,
        courseId,
        ...change,
        primaryTeacherId: primaryId,
      },
      'course teachers changed',
    );
  }
  return course;
}

/** Whether `teacherId` is assigned to `courseId` right now (invariant 4). */
export async function isTeacherAssigned(
  db: Pool | PoolClient,
  teacherId: string,
  courseId: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    'SELECT 1 FROM course_teacher WHERE course_id = $1 AND teacher_id = $2',
    [courseId, teacherId],
  );
  return rowCount === 1;
}

/** A course as its assigned teacher sees it on their profile (F-204). */
export interface AssignedCourse {
  id: string;
  title: string;
  slug: string;
  status: CourseStatus;
  isPrimary: boolean;
}

/**
 * The courses `teacherId` is assigned to, by title. Archived courses are left
 * out: they are hidden and read-only (invariant 9), not a current
 * responsibility. Only this teacher's own rows are read — co-teachers and
 * other teachers' courses never appear.
 */
export async function listAssignedCourses(
  db: Pool | PoolClient,
  teacherId: string,
): Promise<AssignedCourse[]> {
  const { rows } = await db.query<{
    id: string;
    title: string;
    slug: string;
    status: CourseStatus;
    is_primary: boolean;
  }>(
    `SELECT c.id, c.title, c.slug, c.status, ct.is_primary
       FROM course_teacher ct
       JOIN courses c ON c.id = ct.course_id
      WHERE ct.teacher_id = $1 AND c.status <> 'archived'
      ORDER BY lower(c.title), c.id`,
    [teacherId],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    slug: r.slug,
    status: r.status,
    isPrimary: r.is_primary,
  }));
}
