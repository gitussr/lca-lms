/**
 * A course's syllabus as its students see it (F-604): subjects → chapters →
 * published lessons, in order. Read-only, and separate from the editors'
 * functions, which return drafts.
 *
 * - Access is F-504's `requireStudentCourseAccess`, on every call: a denied
 *   student gets the same 404 as for a course that doesn't exist (decision
 *   2026-12-22), with the reason only in the log.
 * - Only live rows and published lessons. Subjects and chapters have no draft
 *   status of their own: one without a published lesson is left out, so the
 *   titles of unfinished material don't show.
 * - Titles only. A lesson's body comes from opening it (F-605).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import { NotFoundError } from '../../shared/errors.js';
import { requireStudentCourseAccess } from '../enrollment/access.service.js';
import { VISIBLE_LESSON_STATUS } from '../lessons/lessons.service.js';

interface Titled {
  id: string;
  title: string;
}

export interface StudentSyllabus {
  course: Titled;
  subjects: (Titled & { chapters: (Titled & { lessons: Titled[] })[] })[];
}

export async function getStudentSyllabus(
  studentId: string,
  courseId: string,
  { pool, log }: { pool: Pool; log: FastifyBaseLogger },
): Promise<StudentSyllabus> {
  await requireStudentCourseAccess(pool, studentId, courseId, log);

  const { rows: courses } = await pool.query<Titled>(
    'SELECT id, title FROM courses WHERE id = $1',
    [courseId],
  );
  const course = courses[0];
  if (!course) throw new NotFoundError('Course not found');

  const { rows } = await pool.query<{
    subject_id: string;
    subject_title: string;
    chapter_id: string;
    chapter_title: string;
    lesson_id: string;
    lesson_title: string;
  }>(
    `SELECT s.id AS subject_id, s.title AS subject_title,
            c.id AS chapter_id, c.title AS chapter_title,
            l.id AS lesson_id, l.title AS lesson_title
       FROM subjects s
       JOIN chapters c ON c.subject_id = s.id AND c.deleted_at IS NULL
       JOIN lessons l ON l.chapter_id = c.id AND l.deleted_at IS NULL AND l.status = $2
      WHERE s.course_id = $1 AND s.deleted_at IS NULL
      ORDER BY s.position, c.position, l.position`,
    [courseId, VISIBLE_LESSON_STATUS],
  );

  // Rows arrive grouped by subject, then chapter: start a new group when the id changes.
  const subjects: StudentSyllabus['subjects'] = [];
  for (const row of rows) {
    let subject = subjects.at(-1);
    if (subject?.id !== row.subject_id) {
      subject = { id: row.subject_id, title: row.subject_title, chapters: [] };
      subjects.push(subject);
    }
    let chapter = subject.chapters.at(-1);
    if (chapter?.id !== row.chapter_id) {
      chapter = { id: row.chapter_id, title: row.chapter_title, lessons: [] };
      subject.chapters.push(chapter);
    }
    chapter.lessons.push({ id: row.lesson_id, title: row.lesson_title });
  }
  return { course, subjects };
}
