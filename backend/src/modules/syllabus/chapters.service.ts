/**
 * Chapters: the second level of a course's syllabus, under a subject (F-602).
 *
 * Permission is always resolved back to the owning course (invariant 4):
 * the subject is looked up, then `authorizeSyllabusCourse` decides exactly as
 * for subjects (F-601). A subject that doesn't exist or was deleted is 404
 * for an admin and 403 for anyone else — logged `access.syllabus.denied` —
 * so a teacher can't probe ids. A chapter is only reachable through its own
 * subject (404 otherwise).
 *
 * - Order is explicit: `position` 1..n among a subject's live chapters
 *   (see positions.ts). New chapters go last; a delete closes the gap.
 * - Titles are trimmed and unique per subject, case-insensitively, among live
 *   chapters → 409 `CHAPTER_TITLE_TAKEN`.
 * - Delete is soft (D7). Deleting a subject leaves its chapters' rows as
 *   they are; they become unreachable with it.
 * - Every write locks the course row (as subjects do), then checks the
 *   subject is still live, so a concurrent subject delete or course archive
 *   can't slip in between check and write.
 * - Changes are logged as `syllabus.chapter.*` with ids only.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import {
  ChapterTitleTakenError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import { closeGap, countLive, LEVELS, reorder } from './positions.js';
import {
  authorizeSyllabusCourse,
  type SyllabusActor,
  type SyllabusCourse,
  type SyllabusDeps,
} from './subjects.service.js';

/** More than any real subject needs; bounds a reorder request. */
export const MAX_CHAPTERS_PER_SUBJECT = 100;

export interface Chapter {
  id: string;
  title: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface SyllabusSubject {
  id: string;
  title: string;
}

export interface ChapterList {
  course: SyllabusCourse;
  subject: SyllabusSubject;
  items: Chapter[];
}

interface ChapterRow {
  id: string;
  title: string;
  position: number;
  created_at: Date;
  updated_at: Date;
}

const CHAPTER_COLUMNS = 'id, title, position, created_at, updated_at';

const toChapter = (row: ChapterRow): Chapter => ({
  id: row.id,
  title: row.title,
  position: row.position,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

function isTitleTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23505' && e.constraint === 'chapters_subject_title_key';
}

async function liveSubject(
  db: Pool | PoolClient,
  subjectId: string,
): Promise<(SyllabusSubject & { courseId: string }) | undefined> {
  const { rows } = await db.query<SyllabusSubject & { courseId: string }>(
    `SELECT id, title, course_id AS "courseId" FROM subjects
      WHERE id = $1 AND deleted_at IS NULL`,
    [subjectId],
  );
  return rows[0];
}

/**
 * The subject and its course, if `actor` may read (or, with `write`, change)
 * the subject's chapters; otherwise throws. With `write` the course row is
 * locked until the transaction ends.
 */
export async function authorizeSyllabusSubject(
  db: Pool | PoolClient,
  actor: SyllabusActor,
  subjectId: string,
  { write, log }: { write: boolean; log: FastifyBaseLogger },
): Promise<{ course: SyllabusCourse; subject: SyllabusSubject }> {
  const found = await liveSubject(db, subjectId);
  if (!found) {
    if (actor.role === 'admin') throw new NotFoundError('Subject not found');
    log.warn({ event: 'access.syllabus.denied', userId: actor.id, subjectId }, 'syllabus denied');
    throw new ForbiddenError('You are not assigned to this course');
  }
  const course = await authorizeSyllabusCourse(db, actor, found.courseId, { write, log });
  // Re-read under the course lock: the subject may have been deleted meanwhile.
  const subject = write ? await liveSubject(db, subjectId) : found;
  if (!subject) throw new NotFoundError('Subject not found');
  return { course, subject: { id: subject.id, title: subject.title } };
}

async function liveChapters(db: Pool | PoolClient, subjectId: string): Promise<Chapter[]> {
  const { rows } = await db.query<ChapterRow>(
    `SELECT ${CHAPTER_COLUMNS} FROM chapters
      WHERE subject_id = $1 AND deleted_at IS NULL
      ORDER BY position`,
    [subjectId],
  );
  return rows.map(toChapter);
}

export async function listChapters(
  actor: SyllabusActor,
  subjectId: string,
  { pool, log }: SyllabusDeps,
): Promise<ChapterList> {
  const scope = await authorizeSyllabusSubject(pool, actor, subjectId, { write: false, log });
  return { ...scope, items: await liveChapters(pool, subjectId) };
}

export async function createChapter(
  actor: SyllabusActor,
  subjectId: string,
  input: { title: string },
  { pool, log }: SyllabusDeps,
): Promise<Chapter> {
  const { chapter, courseId } = await inTransaction(pool, async (client) => {
    const { course } = await authorizeSyllabusSubject(client, actor, subjectId, {
      write: true,
      log,
    });
    const { n, last } = await countLive(client, LEVELS.chapters, subjectId);
    if (n >= MAX_CHAPTERS_PER_SUBJECT) {
      throw new ConflictError(`A subject can have at most ${MAX_CHAPTERS_PER_SUBJECT} chapters`);
    }
    try {
      const { rows } = await client.query<ChapterRow>(
        `INSERT INTO chapters (subject_id, title, position) VALUES ($1, $2, $3)
         RETURNING ${CHAPTER_COLUMNS}`,
        [subjectId, input.title.trim(), last + 1],
      );
      return { chapter: toChapter(rows[0]!), courseId: course.id };
    } catch (err) {
      if (isTitleTaken(err)) throw new ChapterTitleTakenError();
      throw err;
    }
  });
  log.info(
    {
      event: 'syllabus.chapter.created',
      actorId: actor.id,
      courseId,
      subjectId,
      chapterId: chapter.id,
    },
    'chapter created',
  );
  return chapter;
}

export async function renameChapter(
  actor: SyllabusActor,
  subjectId: string,
  chapterId: string,
  input: { title: string },
  { pool, log }: SyllabusDeps,
): Promise<Chapter> {
  const chapter = await inTransaction(pool, async (client) => {
    await authorizeSyllabusSubject(client, actor, subjectId, { write: true, log });
    try {
      const { rows } = await client.query<ChapterRow>(
        `UPDATE chapters SET title = $3
          WHERE id = $2 AND subject_id = $1 AND deleted_at IS NULL
         RETURNING ${CHAPTER_COLUMNS}`,
        [subjectId, chapterId, input.title.trim()],
      );
      if (!rows[0]) throw new NotFoundError('Chapter not found');
      return toChapter(rows[0]);
    } catch (err) {
      if (isTitleTaken(err)) throw new ChapterTitleTakenError();
      throw err;
    }
  });
  log.info(
    { event: 'syllabus.chapter.renamed', actorId: actor.id, subjectId, chapterId },
    'chapter renamed',
  );
  return chapter;
}

export async function deleteChapter(
  actor: SyllabusActor,
  subjectId: string,
  chapterId: string,
  { pool, log }: SyllabusDeps,
): Promise<void> {
  await inTransaction(pool, async (client) => {
    await authorizeSyllabusSubject(client, actor, subjectId, { write: true, log });
    const { rowCount } = await client.query(
      `UPDATE chapters SET deleted_at = now()
        WHERE id = $2 AND subject_id = $1 AND deleted_at IS NULL`,
      [subjectId, chapterId],
    );
    if (rowCount !== 1) throw new NotFoundError('Chapter not found');
    await closeGap(client, LEVELS.chapters, subjectId);
  });
  log.info(
    { event: 'syllabus.chapter.deleted', actorId: actor.id, subjectId, chapterId },
    'chapter deleted',
  );
}

/** Put the subject's live chapters in the order of `chapterIds`, which must name each once. */
export async function reorderChapters(
  actor: SyllabusActor,
  subjectId: string,
  chapterIds: string[],
  { pool, log }: SyllabusDeps,
): Promise<ChapterList> {
  const result = await inTransaction(pool, async (client) => {
    const scope = await authorizeSyllabusSubject(client, actor, subjectId, { write: true, log });
    const current = (await liveChapters(client, subjectId)).map((c) => c.id);
    await reorder(client, LEVELS.chapters, subjectId, current, chapterIds, {
      field: 'chapterIds',
      message: 'must list every chapter of the subject exactly once',
    });
    return { ...scope, items: await liveChapters(client, subjectId) };
  });
  log.info(
    { event: 'syllabus.chapter.reordered', actorId: actor.id, subjectId },
    'chapters reordered',
  );
  return result;
}
