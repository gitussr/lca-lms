/**
 * Live classes as a student sees them (F-803): those not over yet, in the
 * courses F-504's `listStudentCourses` says the student may open right now.
 *
 * A class can be joined from `joinMinutes` before the start until the end, and
 * never when cancelled. Only then is an outside meeting's link in the answer;
 * an in-app class (`inApp`) has none. Until then `joinOpensAt` says when to come back. The lesson is named only
 * while students can open it.
 */
import type { Pool } from 'pg';

import { listStudentCourses, type StudentCourse } from '../enrollment/access.service.js';
import { VISIBLE_LESSON_STATUS } from '../lessons/lessons.service.js';
import { addMinutes, isJoinOpen, type LiveClassStatus } from './live-classes.rules.js';

export const MAX_STUDENT_LIVE_CLASSES = 50;

export interface StudentLiveClass {
  id: string;
  title: string;
  course: { id: string; title: string };
  lesson: { id: string; title: string } | null;
  hostName: string | null;
  startsAt: string;
  endsAt: string;
  status: LiveClassStatus;
  joinOpensAt: string;
  canJoin: boolean;
  inApp: boolean;
  meetingUrl: string | null;
}

export interface StudentLiveClassOptions {
  now: Date;
  joinMinutes: number;
  limit?: number;
  /** The student's courses, when the caller has already read them. */
  courses?: StudentCourse[];
}

export async function listStudentLiveClasses(
  pool: Pool,
  studentId: string,
  { now, joinMinutes, limit = MAX_STUDENT_LIVE_CLASSES, courses }: StudentLiveClassOptions,
): Promise<StudentLiveClass[]> {
  const open = courses ?? (await listStudentCourses(pool, studentId));
  const titles = new Map(open.map((c) => [c.id, c.title]));
  const { rows } = await pool.query<{
    id: string;
    course_id: string;
    title: string;
    starts_at: Date;
    ends_at: Date;
    status: LiveClassStatus;
    meeting_url: string | null;
    host_name: string | null;
    lesson_id: string | null;
    lesson_title: string | null;
  }>(
    `SELECT lc.id, lc.course_id, lc.title, lc.starts_at, lc.ends_at, lc.status, lc.meeting_url,
            h.full_name AS host_name, l.id AS lesson_id, l.title AS lesson_title
       FROM live_classes lc
       LEFT JOIN users h ON h.id = lc.host_id
       LEFT JOIN (lessons l
                  JOIN chapters c ON c.id = l.chapter_id AND c.deleted_at IS NULL
                  JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL)
              ON l.id = lc.lesson_id AND l.deleted_at IS NULL AND l.status = $3
      WHERE lc.course_id = ANY($1::uuid[]) AND lc.deleted_at IS NULL AND lc.ends_at > $2
      ORDER BY lc.starts_at, lc.id
      LIMIT $4`,
    [open.map((c) => c.id), now, VISIBLE_LESSON_STATUS, limit],
  );
  return rows.map((r) => {
    const canJoin = isJoinOpen(
      { status: r.status, startsAt: r.starts_at, endsAt: r.ends_at },
      now,
      joinMinutes,
    );
    return {
      id: r.id,
      title: r.title,
      course: { id: r.course_id, title: titles.get(r.course_id)! },
      lesson:
        r.lesson_id !== null && r.lesson_title !== null
          ? { id: r.lesson_id, title: r.lesson_title }
          : null,
      hostName: r.host_name,
      startsAt: r.starts_at.toISOString(),
      endsAt: r.ends_at.toISOString(),
      status: r.status,
      joinOpensAt: addMinutes(r.starts_at, -joinMinutes).toISOString(),
      canJoin,
      inApp: r.meeting_url === null,
      meetingUrl: canJoin ? r.meeting_url : null,
    };
  });
}
