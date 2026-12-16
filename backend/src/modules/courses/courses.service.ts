/**
 * Admin course management (F-301).
 *
 * - Create → always `draft`; publish it below. Title trimmed; slug as
 *   sent (the schema only admits lower-case slugs); description optional,
 *   blank = none. A slug in use — by any course, archived included — → 409
 *   `SLUG_TAKEN`.
 * - List → newest first, paginated; `q` matches title or slug literally;
 *   `status` filters; without one, archived courses are left out.
 * - Get → any course, archived included.
 * - Edit → title / slug / description. Status is not editable here (publish,
 *   unpublish and archive below). An archived course is read-only → 409.
 * - Publish / unpublish (F-303) → `draft` ⇄ `published`; idempotent (the
 *   same state again changes and logs nothing); an archived course → 409.
 *   Only the status moves: teachers, and later enrollments and progress,
 *   are untouched, so a course can be pulled back and republished.
 * - Archive → `status = archived` + `archived_at`; idempotent; nothing is
 *   deleted (invariant 9).
 *
 * Every course carries its assigned teachers, primary first (F-302; set by
 * `course-teachers.service.ts`). Archived teachers are left out.
 *
 * Every change is logged (`admin.course.*`) with ids and field names only,
 * until F-1201's audit table.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { ConflictError, NotFoundError, SlugTakenError } from '../../shared/errors.js';
import { inTransaction, likePattern, type Page } from '../../shared/sql.js';
import type { UserStatus } from '../users/users.model.js';

export const COURSE_STATUSES = ['draft', 'published', 'archived'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

export interface CourseTeacher {
  id: string;
  fullName: string;
  email: string;
  status: UserStatus;
  isPrimary: boolean;
}

export interface Course {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  status: CourseStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  teachers: CourseTeacher[];
}

export interface CourseInput {
  title: string;
  slug: string;
  description?: string | null;
}

export interface CourseListQuery {
  q?: string;
  status?: CourseStatus;
  page: number;
  pageSize: number;
}

export interface CourseDeps {
  pool: Pool;
  clock: () => Date;
  log: FastifyBaseLogger;
}

export interface CourseRow {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  status: CourseStatus;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  teachers: CourseTeacher[];
}

/** Columns for `CourseRow`, in any query whose only table is `courses`. */
const COLUMNS = `id, title, slug, description, status, created_at, updated_at, archived_at,
  (SELECT COALESCE(
            json_agg(json_build_object('id', u.id, 'fullName', u.full_name, 'email', u.email,
                                       'status', u.status, 'isPrimary', ct.is_primary)
                     ORDER BY ct.is_primary DESC, u.full_name, u.id),
            '[]'::json)
     FROM course_teacher ct JOIN users u ON u.id = ct.teacher_id
    WHERE ct.course_id = courses.id AND u.deleted_at IS NULL) AS teachers`;

/** Allow-list serializer: nothing else from the row can leave. */
export function toCourse(row: CourseRow): Course {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    description: row.description,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    archivedAt: row.archived_at ? row.archived_at.toISOString() : null,
    teachers: row.teachers,
  };
}

/** Trim; blank means "none". */
function cleanDescription(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function isSlugConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'courses_slug_key';
}

function onlyRow(rows: CourseRow[]): CourseRow {
  const row = rows[0];
  if (!row) throw new Error('courses: query returned no row');
  return row;
}

export async function fetchCourse(
  db: Pool | PoolClient,
  id: string,
  lock = false,
): Promise<CourseRow | null> {
  const { rows } = await db.query<CourseRow>(
    `SELECT ${COLUMNS} FROM courses WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0] ?? null;
}

export async function createCourse(
  input: CourseInput,
  actorId: string,
  { pool, log }: CourseDeps,
): Promise<Course> {
  try {
    const { rows } = await pool.query<CourseRow>(
      `INSERT INTO courses (title, slug, description, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING ${COLUMNS}`,
      [input.title.trim(), input.slug, cleanDescription(input.description) ?? null, actorId],
    );
    const course = toCourse(onlyRow(rows));
    log.info({ event: 'admin.course.created', actorId, courseId: course.id }, 'course created');
    return course;
  } catch (err) {
    if (isSlugConflict(err)) throw new SlugTakenError();
    throw err;
  }
}

export async function listCourses(
  query: CourseListQuery,
  { pool }: Pick<CourseDeps, 'pool'>,
): Promise<Page<Course>> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (query.status) {
    params.push(query.status);
    where.push(`status = $${params.length}`);
  } else {
    where.push(`status <> 'archived'`);
  }
  const term = query.q?.trim();
  if (term) {
    params.push(likePattern(term));
    where.push(
      `(title ILIKE $${params.length} ESCAPE '\\' OR slug ILIKE $${params.length} ESCAPE '\\')`,
    );
  }
  const from = `FROM courses WHERE ${where.join(' AND ')}`;

  const [{ rows: countRows }, { rows }] = await Promise.all([
    pool.query<{ total: string }>(`SELECT count(*) AS total ${from}`, params),
    pool.query<CourseRow>(
      `SELECT ${COLUMNS} ${from}
       ORDER BY created_at DESC, id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.pageSize, (query.page - 1) * query.pageSize],
    ),
  ]);
  return {
    items: rows.map(toCourse),
    page: query.page,
    pageSize: query.pageSize,
    total: Number(countRows[0]?.total ?? 0),
  };
}

export async function getCourse(id: string, { pool }: Pick<CourseDeps, 'pool'>): Promise<Course> {
  const row = await fetchCourse(pool, id);
  if (!row) throw new NotFoundError('Course not found');
  return toCourse(row);
}

export async function updateCourse(
  id: string,
  changes: Partial<CourseInput>,
  actorId: string,
  { pool, log }: CourseDeps,
): Promise<Course> {
  try {
    const row = await inTransaction(pool, async (client) => {
      const current = await fetchCourse(client, id, true);
      if (!current) throw new NotFoundError('Course not found');
      if (current.status === 'archived') {
        throw new ConflictError('Archived courses cannot be edited');
      }
      const description = cleanDescription(changes.description);
      const { rows } = await client.query<CourseRow>(
        `UPDATE courses
            SET title = COALESCE($2, title),
                slug = COALESCE($3, slug),
                description = CASE WHEN $4 THEN $5 ELSE description END
          WHERE id = $1
          RETURNING ${COLUMNS}`,
        [
          id,
          changes.title?.trim() ?? null,
          changes.slug ?? null,
          description !== undefined,
          description ?? null,
        ],
      );
      return onlyRow(rows);
    });
    log.info(
      { event: 'admin.course.updated', actorId, courseId: id, fields: Object.keys(changes).sort() },
      'course updated',
    );
    return toCourse(row);
  } catch (err) {
    if (isSlugConflict(err)) throw new SlugTakenError();
    throw err;
  }
}

export async function archiveCourse(
  id: string,
  actorId: string,
  { pool, clock, log }: CourseDeps,
): Promise<Course> {
  const { row, changed, from } = await inTransaction(pool, async (client) => {
    const current = await fetchCourse(client, id, true);
    if (!current) throw new NotFoundError('Course not found');
    if (current.status === 'archived') {
      return { row: current, changed: false, from: current.status };
    }
    const { rows } = await client.query<CourseRow>(
      `UPDATE courses SET status = 'archived', archived_at = $2
        WHERE id = $1
        RETURNING ${COLUMNS}`,
      [id, clock()],
    );
    return { row: onlyRow(rows), changed: true, from: current.status };
  });
  if (changed) {
    log.info({ event: 'admin.course.archived', actorId, courseId: id, from }, 'course archived');
  }
  return toCourse(row);
}

/** The states an admin can move a course between with publish / unpublish. */
export type PublishState = Extract<CourseStatus, 'draft' | 'published'>;

/**
 * Publish (`published`) or unpublish (`draft`) a course (F-303). Logs
 * `admin.course.published` / `admin.course.unpublished` on a real change.
 */
export async function setPublishState(
  id: string,
  to: PublishState,
  actorId: string,
  { pool, log }: CourseDeps,
): Promise<Course> {
  const { row, changed } = await inTransaction(pool, async (client) => {
    const current = await fetchCourse(client, id, true);
    if (!current) throw new NotFoundError('Course not found');
    if (current.status === 'archived') {
      throw new ConflictError(
        `Archived courses cannot be ${to === 'published' ? 'published' : 'unpublished'}`,
      );
    }
    if (current.status === to) return { row: current, changed: false };
    const { rows } = await client.query<CourseRow>(
      `UPDATE courses SET status = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, to],
    );
    return { row: onlyRow(rows), changed: true };
  });
  if (changed) {
    const event = to === 'published' ? 'admin.course.published' : 'admin.course.unpublished';
    log.info({ event, actorId, courseId: id }, `course ${event.slice('admin.course.'.length)}`);
  }
  return toCourse(row);
}
