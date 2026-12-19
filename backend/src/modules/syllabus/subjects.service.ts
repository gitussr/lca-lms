/**
 * Subjects: the top level of a course's syllabus (F-601, §7).
 *
 * Who may manage them (invariants 4 and 6): an admin, for any course; a
 * teacher, only for a course they are assigned to right now and that isn't
 * archived. Anything else a teacher asks for is 403 — whether or not the
 * course exists, so ids can't be probed — and logged `access.syllabus.denied`.
 * An admin gets 404 for an unknown course, and an archived course's syllabus
 * is read-only (409 on writes).
 *
 * - Order is explicit: `position` 1..n among live subjects (see positions.ts). New subjects go
 *   last; a delete closes the gap; a reorder names every live subject once.
 * - Titles are trimmed, and unique per course case-insensitively among live
 *   subjects (decision 2026-12-18) → 409 `SUBJECT_TITLE_TAKEN`.
 * - Delete is soft (D7). The subject leaves every list; its row stays.
 * - Every write locks the course row, so writes to one course's syllabus run
 *   one at a time and an archive can't slip in between check and write.
 * - Changes are logged as `syllabus.subject.*` with ids only, until F-1201's
 *   audit table.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import type { UserRole } from '../../shared/auth-context.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  SubjectTitleTakenError,
} from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import { isTeacherAssigned } from '../courses/course-teachers.service.js';
import type { CourseStatus } from '../courses/courses.service.js';
import { closeGap, countLive, LEVELS, reorder } from './positions.js';

/** More than any real course needs; bounds a reorder request. */
export const MAX_SUBJECTS_PER_COURSE = 100;

export interface SyllabusActor {
  id: string;
  role: UserRole;
}

export interface SyllabusDeps {
  pool: Pool;
  log: FastifyBaseLogger;
}

export interface Subject {
  id: string;
  title: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface SyllabusCourse {
  id: string;
  title: string;
  status: CourseStatus;
}

export interface SubjectList {
  course: SyllabusCourse;
  items: Subject[];
}

interface SubjectRow {
  id: string;
  title: string;
  position: number;
  created_at: Date;
  updated_at: Date;
}

const SUBJECT_COLUMNS = 'id, title, position, created_at, updated_at';

const toSubject = (row: SubjectRow): Subject => ({
  id: row.id,
  title: row.title,
  position: row.position,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

function isTitleTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'subjects_course_title_key';
}

/**
 * The course, if `actor` may read (or, with `write`, change) its syllabus;
 * otherwise throws. With `write` the course row is locked until the
 * transaction ends.
 */
export async function authorizeSyllabusCourse(
  db: Pool | PoolClient,
  actor: SyllabusActor,
  courseId: string,
  { write, log }: { write: boolean; log: FastifyBaseLogger },
): Promise<SyllabusCourse> {
  const { rows } = await db.query<SyllabusCourse>(
    `SELECT id, title, status FROM courses WHERE id = $1 ${write ? 'FOR NO KEY UPDATE' : ''}`,
    [courseId],
  );
  const course = rows[0];
  const deny = (): never => {
    log.warn({ event: 'access.syllabus.denied', userId: actor.id, courseId }, 'syllabus denied');
    throw new ForbiddenError('You are not assigned to this course');
  };

  if (actor.role === 'admin') {
    if (!course) throw new NotFoundError('Course not found');
  } else if (actor.role !== 'teacher' || !course || course.status === 'archived') {
    return deny();
  } else if (!(await isTeacherAssigned(db, actor.id, courseId))) {
    return deny();
  }

  if (write && course.status === 'archived') {
    throw new ConflictError("An archived course's syllabus cannot be changed");
  }
  return course;
}

async function liveSubjects(db: Pool | PoolClient, courseId: string): Promise<Subject[]> {
  const { rows } = await db.query<SubjectRow>(
    `SELECT ${SUBJECT_COLUMNS} FROM subjects
      WHERE course_id = $1 AND deleted_at IS NULL
      ORDER BY position`,
    [courseId],
  );
  return rows.map(toSubject);
}

export async function listSubjects(
  actor: SyllabusActor,
  courseId: string,
  { pool, log }: SyllabusDeps,
): Promise<SubjectList> {
  const course = await authorizeSyllabusCourse(pool, actor, courseId, { write: false, log });
  return { course, items: await liveSubjects(pool, courseId) };
}

export async function createSubject(
  actor: SyllabusActor,
  courseId: string,
  input: { title: string },
  { pool, log }: SyllabusDeps,
): Promise<Subject> {
  const subject = await inTransaction(pool, async (client) => {
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const { n, last } = await countLive(client, LEVELS.subjects, courseId);
    if (n >= MAX_SUBJECTS_PER_COURSE) {
      throw new ConflictError(`A course can have at most ${MAX_SUBJECTS_PER_COURSE} subjects`);
    }
    try {
      const { rows } = await client.query<SubjectRow>(
        `INSERT INTO subjects (course_id, title, position) VALUES ($1, $2, $3)
         RETURNING ${SUBJECT_COLUMNS}`,
        [courseId, input.title.trim(), last + 1],
      );
      return toSubject(rows[0]!);
    } catch (err) {
      if (isTitleTaken(err)) throw new SubjectTitleTakenError();
      throw err;
    }
  });
  log.info(
    { event: 'syllabus.subject.created', actorId: actor.id, courseId, subjectId: subject.id },
    'subject created',
  );
  return subject;
}

export async function renameSubject(
  actor: SyllabusActor,
  courseId: string,
  subjectId: string,
  input: { title: string },
  { pool, log }: SyllabusDeps,
): Promise<Subject> {
  const subject = await inTransaction(pool, async (client) => {
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    try {
      const { rows } = await client.query<SubjectRow>(
        `UPDATE subjects SET title = $3
          WHERE id = $2 AND course_id = $1 AND deleted_at IS NULL
         RETURNING ${SUBJECT_COLUMNS}`,
        [courseId, subjectId, input.title.trim()],
      );
      if (!rows[0]) throw new NotFoundError('Subject not found');
      return toSubject(rows[0]);
    } catch (err) {
      if (isTitleTaken(err)) throw new SubjectTitleTakenError();
      throw err;
    }
  });
  log.info(
    { event: 'syllabus.subject.renamed', actorId: actor.id, courseId, subjectId },
    'subject renamed',
  );
  return subject;
}

export async function deleteSubject(
  actor: SyllabusActor,
  courseId: string,
  subjectId: string,
  { pool, log }: SyllabusDeps,
): Promise<void> {
  await inTransaction(pool, async (client) => {
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const { rowCount } = await client.query(
      `UPDATE subjects SET deleted_at = now()
        WHERE id = $2 AND course_id = $1 AND deleted_at IS NULL`,
      [courseId, subjectId],
    );
    if (rowCount !== 1) throw new NotFoundError('Subject not found');
    await closeGap(client, LEVELS.subjects, courseId);
  });
  log.info(
    { event: 'syllabus.subject.deleted', actorId: actor.id, courseId, subjectId },
    'subject deleted',
  );
}

/** Put the course's live subjects in the order of `subjectIds`, which must name each once. */
export async function reorderSubjects(
  actor: SyllabusActor,
  courseId: string,
  subjectIds: string[],
  { pool, log }: SyllabusDeps,
): Promise<SubjectList> {
  const result = await inTransaction(pool, async (client) => {
    const course = await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const current = (await liveSubjects(client, courseId)).map((s) => s.id);
    await reorder(client, LEVELS.subjects, courseId, current, subjectIds, {
      field: 'subjectIds',
      message: 'must list every subject of the course exactly once',
    });
    return { course, items: await liveSubjects(client, courseId) };
  });
  log.info(
    { event: 'syllabus.subject.reordered', actorId: actor.id, courseId },
    'subjects reordered',
  );
  return result;
}
