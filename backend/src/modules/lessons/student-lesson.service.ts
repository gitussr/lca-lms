/**
 * A lesson as a student reads it (F-605). Read-only, and separate from the
 * editors' functions in lessons.service.ts, which return drafts.
 *
 * Access is F-504's `requireStudentLessonAccess`, on every call; a denied
 * student gets the same 404 as for a lesson that doesn't exist.
 *
 * `body` is plain text, never HTML: clients must render it as text.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import { NotFoundError } from '../../shared/errors.js';
import { requireStudentLessonAccess } from '../enrollment/access.service.js';
import { findLessonVideo } from '../videos/videos.model.js';
import { VISIBLE_LESSON_STATUS } from './lessons.service.js';

interface Titled {
  id: string;
  title: string;
}

export interface StudentLesson {
  course: Titled;
  subject: Titled;
  chapter: Titled;
  lesson: Titled & { body: string };
  /** Played from `GET /me/lessons/:lessonId/video` (F-703). */
  video: { id: string; sizeBytes: number } | null;
}

export async function getStudentLesson(
  studentId: string,
  lessonId: string,
  { pool, log }: { pool: Pool; log: FastifyBaseLogger },
): Promise<StudentLesson> {
  await requireStudentLessonAccess(pool, studentId, lessonId, log);

  // The status is checked again so an unpublish between the two queries can't leak a draft.
  const { rows } = await pool.query<{
    course_id: string;
    course_title: string;
    subject_id: string;
    subject_title: string;
    chapter_id: string;
    chapter_title: string;
    title: string;
    body: string;
  }>(
    `SELECT co.id AS course_id, co.title AS course_title,
            s.id AS subject_id, s.title AS subject_title,
            c.id AS chapter_id, c.title AS chapter_title,
            l.title, l.body
       FROM lessons l
       JOIN chapters c ON c.id = l.chapter_id
       JOIN subjects s ON s.id = c.subject_id
       JOIN courses co ON co.id = s.course_id
      WHERE l.id = $1 AND l.deleted_at IS NULL AND l.status = $2`,
    [lessonId, VISIBLE_LESSON_STATUS],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError('Lesson not found');
  const video = await findLessonVideo(pool, lessonId);
  return {
    course: { id: row.course_id, title: row.course_title },
    subject: { id: row.subject_id, title: row.subject_title },
    chapter: { id: row.chapter_id, title: row.chapter_title },
    lesson: { id: lessonId, title: row.title, body: row.body },
    video: video && { id: video.id, sizeBytes: Number(video.size_bytes) },
  };
}
