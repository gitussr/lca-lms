/**
 * Lessons: the third level of a course's syllabus, under a chapter (F-603).
 *
 * Permission is always resolved back to the owning course (invariant 4):
 * Lesson → Chapter → Subject → Course, every link live, then
 * `authorizeSyllabusCourse` decides exactly as for subjects (F-601). A
 * chapter that doesn't exist, or that was deleted (itself or its subject), is
 * 404 for an admin and 403 for anyone else — logged `access.syllabus.denied`
 * — so a teacher can't probe ids. A lesson is only reachable through its own
 * chapter (404 otherwise).
 *
 * - A new lesson is a `draft`; publishing is a change of `status`. These
 *   functions serve editors and return drafts too: student reads (F-604,
 *   F-605) must not use them, and must filter on `VISIBLE_LESSON_STATUS`.
 * - `body` is plain text, never HTML: clients must render it as text. Lists
 *   leave it out; only `getLesson` and the writes return it.
 * - Order, titles, soft delete and locking follow chapters (F-602); a taken
 *   title is 409 `LESSON_TITLE_TAKEN`.
 * - Changes are logged as `syllabus.lesson.*` with ids, changed field names
 *   and status only — never the title or body.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import {
  ConflictError,
  ForbiddenError,
  LessonTitleTakenError,
  NotFoundError,
} from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import type { SyllabusSubject } from '../syllabus/chapters.service.js';
import { closeGap, countLive, LEVELS, reorder } from '../syllabus/positions.js';
import {
  authorizeSyllabusCourse,
  type SyllabusActor,
  type SyllabusCourse,
  type SyllabusDeps,
} from '../syllabus/subjects.service.js';
import { findLessonVideo, toLessonVideo, type LessonVideo } from '../videos/videos.model.js';

/** More than any real chapter needs; bounds a reorder request. */
export const MAX_LESSONS_PER_CHAPTER = 100;
/** Mirrors the database CHECK. */
export const MAX_LESSON_BODY_LENGTH = 50_000;

export const LESSON_STATUSES = ['draft', 'published'] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];
/** The only lesson status students can see (F-604, F-605). */
export const VISIBLE_LESSON_STATUS: LessonStatus = 'published';

export interface LessonSummary {
  id: string;
  title: string;
  status: LessonStatus;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface Lesson extends LessonSummary {
  body: string;
}

/** Where a lesson sits: every level above it. */
export interface LessonScope {
  course: SyllabusCourse;
  subject: SyllabusSubject;
  chapter: { id: string; title: string };
}

export interface LessonList extends LessonScope {
  items: LessonSummary[];
}

export interface LessonDetail extends LessonScope {
  lesson: Lesson;
  video: LessonVideo | null;
}

export interface LessonChanges {
  title?: string;
  body?: string;
  status?: LessonStatus;
}

interface LessonSummaryRow {
  id: string;
  title: string;
  status: LessonStatus;
  position: number;
  created_at: Date;
  updated_at: Date;
}

type LessonRow = LessonSummaryRow & { body: string };

const SUMMARY_COLUMNS = 'id, title, status, position, created_at, updated_at';
const LESSON_COLUMNS = `${SUMMARY_COLUMNS}, body`;

const toSummary = (row: LessonSummaryRow): LessonSummary => ({
  id: row.id,
  title: row.title,
  status: row.status,
  position: row.position,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const toLesson = (row: LessonRow): Lesson => ({ ...toSummary(row), body: row.body });

function isTitleTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'lessons_chapter_title_key';
}

interface ChapterChain {
  title: string;
  subjectId: string;
  subjectTitle: string;
  courseId: string;
}

/** The chapter with its subject and course id, if both it and its subject are live. */
async function liveChapter(
  db: Pool | PoolClient,
  chapterId: string,
): Promise<ChapterChain | undefined> {
  const { rows } = await db.query<ChapterChain>(
    `SELECT c.title, s.id AS "subjectId", s.title AS "subjectTitle", s.course_id AS "courseId"
       FROM chapters c JOIN subjects s ON s.id = c.subject_id
      WHERE c.id = $1 AND c.deleted_at IS NULL AND s.deleted_at IS NULL`,
    [chapterId],
  );
  return rows[0];
}

/**
 * The chapter, its subject and its course, if `actor` may read (or, with
 * `write`, change) the chapter's lessons; otherwise throws. With `write` the
 * course row is locked until the transaction ends.
 */
async function authorizeSyllabusChapter(
  db: Pool | PoolClient,
  actor: SyllabusActor,
  chapterId: string,
  { write, log }: { write: boolean; log: FastifyBaseLogger },
): Promise<LessonScope> {
  const found = await liveChapter(db, chapterId);
  if (!found) {
    if (actor.role === 'admin') throw new NotFoundError('Chapter not found');
    log.warn({ event: 'access.syllabus.denied', userId: actor.id, chapterId }, 'syllabus denied');
    throw new ForbiddenError('You are not assigned to this course');
  }
  const course = await authorizeSyllabusCourse(db, actor, found.courseId, { write, log });
  // Re-read under the course lock: the chapter or subject may have been deleted meanwhile.
  const chapter = write ? await liveChapter(db, chapterId) : found;
  if (!chapter) throw new NotFoundError('Chapter not found');
  return {
    course,
    subject: { id: chapter.subjectId, title: chapter.subjectTitle },
    chapter: { id: chapterId, title: chapter.title },
  };
}

/**
 * `authorizeSyllabusChapter` for one live lesson of that chapter, for things
 * that belong to a lesson (F-701 videos).
 */
export async function authorizeLesson(
  db: Pool | PoolClient,
  actor: SyllabusActor,
  chapterId: string,
  lessonId: string,
  options: { write: boolean; log: FastifyBaseLogger },
): Promise<void> {
  await authorizeSyllabusChapter(db, actor, chapterId, options);
  const { rowCount } = await db.query(
    'SELECT 1 FROM lessons WHERE id = $2 AND chapter_id = $1 AND deleted_at IS NULL',
    [chapterId, lessonId],
  );
  if (rowCount !== 1) throw new NotFoundError('Lesson not found');
}

async function liveLessons(db: Pool | PoolClient, chapterId: string): Promise<LessonSummary[]> {
  const { rows } = await db.query<LessonSummaryRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM lessons
      WHERE chapter_id = $1 AND deleted_at IS NULL
      ORDER BY position`,
    [chapterId],
  );
  return rows.map(toSummary);
}

export async function listLessons(
  actor: SyllabusActor,
  chapterId: string,
  { pool, log }: SyllabusDeps,
): Promise<LessonList> {
  const scope = await authorizeSyllabusChapter(pool, actor, chapterId, { write: false, log });
  return { ...scope, items: await liveLessons(pool, chapterId) };
}

export async function getLesson(
  actor: SyllabusActor,
  chapterId: string,
  lessonId: string,
  { pool, log }: SyllabusDeps,
): Promise<LessonDetail> {
  const scope = await authorizeSyllabusChapter(pool, actor, chapterId, { write: false, log });
  const { rows } = await pool.query<LessonRow>(
    `SELECT ${LESSON_COLUMNS} FROM lessons
      WHERE id = $2 AND chapter_id = $1 AND deleted_at IS NULL`,
    [chapterId, lessonId],
  );
  if (!rows[0]) throw new NotFoundError('Lesson not found');
  const video = await findLessonVideo(pool, lessonId);
  return { ...scope, lesson: toLesson(rows[0]), video: video && toLessonVideo(video) };
}

export async function createLesson(
  actor: SyllabusActor,
  chapterId: string,
  input: { title: string; body?: string },
  { pool, log }: SyllabusDeps,
): Promise<Lesson> {
  const { lesson, courseId } = await inTransaction(pool, async (client) => {
    const { course } = await authorizeSyllabusChapter(client, actor, chapterId, {
      write: true,
      log,
    });
    const { n, last } = await countLive(client, LEVELS.lessons, chapterId);
    if (n >= MAX_LESSONS_PER_CHAPTER) {
      throw new ConflictError(`A chapter can have at most ${MAX_LESSONS_PER_CHAPTER} lessons`);
    }
    try {
      const { rows } = await client.query<LessonRow>(
        `INSERT INTO lessons (chapter_id, title, body, position) VALUES ($1, $2, $3, $4)
         RETURNING ${LESSON_COLUMNS}`,
        [chapterId, input.title.trim(), input.body ?? '', last + 1],
      );
      return { lesson: toLesson(rows[0]!), courseId: course.id };
    } catch (err) {
      if (isTitleTaken(err)) throw new LessonTitleTakenError();
      throw err;
    }
  });
  log.info(
    {
      event: 'syllabus.lesson.created',
      actorId: actor.id,
      courseId,
      chapterId,
      lessonId: lesson.id,
    },
    'lesson created',
  );
  return lesson;
}

/** Change any of title, body and status; fields left out keep their value. */
export async function updateLesson(
  actor: SyllabusActor,
  chapterId: string,
  lessonId: string,
  changes: LessonChanges,
  { pool, log }: SyllabusDeps,
): Promise<Lesson> {
  const lesson = await inTransaction(pool, async (client) => {
    await authorizeSyllabusChapter(client, actor, chapterId, { write: true, log });
    try {
      const { rows } = await client.query<LessonRow>(
        `UPDATE lessons
            SET title = coalesce($3, title), body = coalesce($4, body), status = coalesce($5, status)
          WHERE id = $2 AND chapter_id = $1 AND deleted_at IS NULL
         RETURNING ${LESSON_COLUMNS}`,
        [
          chapterId,
          lessonId,
          changes.title?.trim() ?? null,
          changes.body ?? null,
          changes.status ?? null,
        ],
      );
      if (!rows[0]) throw new NotFoundError('Lesson not found');
      return toLesson(rows[0]);
    } catch (err) {
      if (isTitleTaken(err)) throw new LessonTitleTakenError();
      throw err;
    }
  });
  log.info(
    {
      event: 'syllabus.lesson.updated',
      actorId: actor.id,
      chapterId,
      lessonId,
      fields: Object.keys(changes),
      status: lesson.status,
    },
    'lesson updated',
  );
  return lesson;
}

export async function deleteLesson(
  actor: SyllabusActor,
  chapterId: string,
  lessonId: string,
  { pool, log }: SyllabusDeps,
): Promise<void> {
  await inTransaction(pool, async (client) => {
    await authorizeSyllabusChapter(client, actor, chapterId, { write: true, log });
    const { rowCount } = await client.query(
      `UPDATE lessons SET deleted_at = now()
        WHERE id = $2 AND chapter_id = $1 AND deleted_at IS NULL`,
      [chapterId, lessonId],
    );
    if (rowCount !== 1) throw new NotFoundError('Lesson not found');
    await closeGap(client, LEVELS.lessons, chapterId);
  });
  log.info(
    { event: 'syllabus.lesson.deleted', actorId: actor.id, chapterId, lessonId },
    'lesson deleted',
  );
}

/** Put the chapter's live lessons in the order of `lessonIds`, which must name each once. */
export async function reorderLessons(
  actor: SyllabusActor,
  chapterId: string,
  lessonIds: string[],
  { pool, log }: SyllabusDeps,
): Promise<LessonList> {
  const result = await inTransaction(pool, async (client) => {
    const scope = await authorizeSyllabusChapter(client, actor, chapterId, { write: true, log });
    const current = (await liveLessons(client, chapterId)).map((l) => l.id);
    await reorder(client, LEVELS.lessons, chapterId, current, lessonIds, {
      field: 'lessonIds',
      message: 'must list every lesson of the chapter exactly once',
    });
    return { ...scope, items: await liveLessons(client, chapterId) };
  });
  log.info(
    { event: 'syllabus.lesson.reordered', actorId: actor.id, chapterId },
    'lessons reordered',
  );
  return result;
}
