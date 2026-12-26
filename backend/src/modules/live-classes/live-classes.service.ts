/**
 * Scheduling live classes (F-801, F-802): for admins, and for teachers in the
 * courses they're assigned to. A class is held in the LMS itself (see
 * calls.service.ts) when it has no link, or on an outside service when it has.
 *
 * - Who may do what is F-601's `authorizeSyllabusCourse`: 403 for a teacher
 *   who isn't assigned, 404 for an admin's unknown course, 409 for a change to
 *   an archived one.
 * - Host: the teacher who schedules the class. When an admin does, the
 *   course's primary teacher at that moment, or nobody.
 * - A class that is over or cancelled can't be changed (409). Cancelling twice
 *   is a no-op. Nothing is deleted: students see that a class was cancelled.
 * - These functions return the meeting link. Student reads are in
 *   student-live-classes.service.ts and must not reuse them.
 * - The link is never logged.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import {
  authorizeSyllabusCourse,
  type SyllabusActor,
  type SyllabusCourse,
} from '../syllabus/subjects.service.js';
import type { CallServer } from './call-server.js';
import {
  addMinutes,
  normalizeMeetingUrl,
  startTimeProblem,
  type LiveClassStatus,
} from './live-classes.rules.js';

/** Bounds the list; far more than a year of daily classes would leave upcoming. */
export const MAX_UPCOMING_PER_COURSE = 400;
/** How many finished classes the course page shows. */
export const PAST_LIMIT = 50;

export interface LiveClassDeps {
  pool: Pool;
  log: FastifyBaseLogger;
  now: Date;
  calls: CallServer | null;
}

export interface LiveClass {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: LiveClassStatus;
  /** Null exactly when `inApp`. */
  meetingUrl: string | null;
  inApp: boolean;
  hostName: string | null;
  lesson: { id: string; title: string } | null;
}

export interface LiveClassInput {
  title: string;
  /** ISO 8601 with an offset. */
  startsAt: string;
  durationMinutes: number;
  /** Null or left out: held in the LMS itself. */
  meetingUrl?: string | null;
  lessonId?: string | null;
}
export type LiveClassChanges = Partial<LiveClassInput>;

export interface CourseLiveClasses {
  course: SyllabusCourse;
  /** Not over yet, soonest first. */
  upcoming: LiveClass[];
  /** Over, latest first; at most `PAST_LIMIT`. */
  past: LiveClass[];
  /** The course's lessons, in syllabus order, to choose `lessonId` from. */
  lessons: { id: string; title: string }[];
  /** Whether a class can be held in the LMS itself. */
  callsAvailable: boolean;
}

interface LiveClassRow {
  id: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  status: LiveClassStatus;
  meeting_url: string | null;
  host_name: string | null;
  lesson_id: string | null;
  lesson_title: string | null;
}

const SELECT = `
  SELECT lc.id, lc.title, lc.starts_at, lc.ends_at, lc.status, lc.meeting_url,
         h.full_name AS host_name, l.id AS lesson_id, l.title AS lesson_title
    FROM live_classes lc
    LEFT JOIN users h ON h.id = lc.host_id
    LEFT JOIN lessons l ON l.id = lc.lesson_id AND l.deleted_at IS NULL`;

const toLiveClass = (row: LiveClassRow): LiveClass => ({
  id: row.id,
  title: row.title,
  startsAt: row.starts_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  status: row.status,
  meetingUrl: row.meeting_url,
  inApp: row.meeting_url === null,
  hostName: row.host_name,
  lesson:
    row.lesson_id !== null && row.lesson_title !== null
      ? { id: row.lesson_id, title: row.lesson_title }
      : null,
});

const invalid = (path: keyof LiveClassInput, message: string): ValidationError =>
  new ValidationError([{ location: 'body', path, message }]);

/** The link to store; null for a class in the LMS, which needs a media server. */
function parseMeetingUrl(value: string | null, calls: CallServer | null): string | null {
  if (value === null) {
    if (!calls) throw invalid('meetingUrl', 'is required: video calls are not set up here');
    return null;
  }
  const url = normalizeMeetingUrl(value);
  if (url === null) throw invalid('meetingUrl', 'must be a link that starts with https://');
  return url;
}

function parseStart(value: string, now: Date): Date {
  const startsAt = new Date(value);
  const problem = startTimeProblem(startsAt, now);
  if (problem) throw invalid('startsAt', problem);
  return startsAt;
}

/** Refuses a lesson that isn't a live part of this course's syllabus. */
async function checkLesson(
  client: PoolClient,
  courseId: string,
  lessonId: string | null,
): Promise<void> {
  if (lessonId === null) return;
  const { rowCount } = await client.query(
    `SELECT 1 FROM lessons l
       JOIN chapters c ON c.id = l.chapter_id AND c.deleted_at IS NULL
       JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
      WHERE l.id = $1 AND l.deleted_at IS NULL AND s.course_id = $2`,
    [lessonId, courseId],
  );
  if (rowCount !== 1) throw invalid('lessonId', 'is not a lesson of this course');
}

async function fetchOne(client: PoolClient, id: string): Promise<LiveClass> {
  const { rows } = await client.query<LiveClassRow>(`${SELECT} WHERE lc.id = $1`, [id]);
  return toLiveClass(rows[0]!);
}

interface CurrentClass {
  starts_at: Date;
  ends_at: Date;
  status: LiveClassStatus;
  lesson_id: string | null;
  meeting_url: string | null;
}

/** The class if it belongs to the course. The course row lock serializes changes. */
async function fetchCurrent(
  client: PoolClient,
  courseId: string,
  liveClassId: string,
): Promise<CurrentClass> {
  const { rows } = await client.query<CurrentClass>(
    `SELECT starts_at, ends_at, status, lesson_id, meeting_url FROM live_classes
      WHERE id = $1 AND course_id = $2 AND deleted_at IS NULL`,
    [liveClassId, courseId],
  );
  if (!rows[0]) throw new NotFoundError('Live class not found');
  return rows[0];
}

export async function listCourseLiveClasses(
  actor: SyllabusActor,
  courseId: string,
  { pool, log, now, calls }: LiveClassDeps,
): Promise<CourseLiveClasses> {
  const course = await authorizeSyllabusCourse(pool, actor, courseId, { write: false, log });
  const [upcoming, past, lessons] = await Promise.all([
    pool.query<LiveClassRow>(
      `${SELECT} WHERE lc.course_id = $1 AND lc.deleted_at IS NULL AND lc.ends_at > $2
        ORDER BY lc.starts_at, lc.id`,
      [courseId, now],
    ),
    pool.query<LiveClassRow>(
      `${SELECT} WHERE lc.course_id = $1 AND lc.deleted_at IS NULL AND lc.ends_at <= $2
        ORDER BY lc.starts_at DESC, lc.id LIMIT ${PAST_LIMIT}`,
      [courseId, now],
    ),
    pool.query<{ id: string; title: string }>(
      `SELECT l.id, l.title FROM lessons l
         JOIN chapters c ON c.id = l.chapter_id AND c.deleted_at IS NULL
         JOIN subjects s ON s.id = c.subject_id AND s.deleted_at IS NULL
        WHERE s.course_id = $1 AND l.deleted_at IS NULL
        ORDER BY s.position, c.position, l.position`,
      [courseId],
    ),
  ]);
  return {
    course,
    upcoming: upcoming.rows.map(toLiveClass),
    past: past.rows.map(toLiveClass),
    lessons: lessons.rows,
    callsAvailable: calls !== null,
  };
}

export async function scheduleLiveClass(
  actor: SyllabusActor,
  courseId: string,
  input: LiveClassInput,
  { pool, log, now, calls }: LiveClassDeps,
): Promise<LiveClass> {
  const liveClass = await inTransaction(pool, async (client) => {
    // Access first: someone who isn't assigned learns nothing from field errors.
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const startsAt = parseStart(input.startsAt, now);
    const endsAt = addMinutes(startsAt, input.durationMinutes);
    if (endsAt <= now) throw invalid('startsAt', 'is in the past');
    const meetingUrl = parseMeetingUrl(input.meetingUrl ?? null, calls);
    const lessonId = input.lessonId ?? null;
    await checkLesson(client, courseId, lessonId);

    const count = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM live_classes
        WHERE course_id = $1 AND deleted_at IS NULL AND ends_at > $2`,
      [courseId, now],
    );
    if (count.rows[0]!.n >= MAX_UPCOMING_PER_COURSE) {
      throw new ConflictError(
        `A course can have at most ${MAX_UPCOMING_PER_COURSE} upcoming live classes`,
      );
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO live_classes
              (course_id, lesson_id, title, starts_at, ends_at, meeting_url, created_by, host_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               CASE WHEN $8 THEN $7::uuid
                    ELSE (SELECT teacher_id FROM course_teacher WHERE course_id = $1 AND is_primary)
               END)
       RETURNING id`,
      [
        courseId,
        lessonId,
        input.title.trim(),
        startsAt,
        endsAt,
        meetingUrl,
        actor.id,
        actor.role === 'teacher',
      ],
    );
    return fetchOne(client, rows[0]!.id);
  });
  log.info(
    { event: 'live_class.scheduled', actorId: actor.id, courseId, liveClassId: liveClass.id },
    'live class scheduled',
  );
  return liveClass;
}

export async function updateLiveClass(
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  changes: LiveClassChanges,
  { pool, log, now, calls }: LiveClassDeps,
): Promise<LiveClass> {
  const liveClass = await inTransaction(pool, async (client) => {
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const current = await fetchCurrent(client, courseId, liveClassId);
    if (current.status === 'cancelled') {
      throw new ConflictError('A cancelled live class cannot be changed');
    }
    if (current.ends_at <= now) {
      throw new ConflictError('A live class that is over cannot be changed');
    }

    // An unchanged start isn't checked again: a class in progress can be extended.
    let startsAt = current.starts_at;
    if (
      changes.startsAt !== undefined &&
      new Date(changes.startsAt).getTime() !== startsAt.getTime()
    ) {
      startsAt = parseStart(changes.startsAt, now);
    }
    const duration =
      changes.durationMinutes ?? (current.ends_at.getTime() - current.starts_at.getTime()) / 60_000;
    const endsAt = addMinutes(startsAt, duration);
    if (endsAt <= now) throw invalid('durationMinutes', 'would end the class in the past');

    const meetingUrl =
      changes.meetingUrl === undefined || changes.meetingUrl === current.meeting_url
        ? current.meeting_url
        : parseMeetingUrl(changes.meetingUrl, calls);
    // Kept as it is even if that lesson has been deleted since.
    let lessonId = current.lesson_id;
    if (changes.lessonId !== undefined && changes.lessonId !== lessonId) {
      lessonId = changes.lessonId;
      await checkLesson(client, courseId, lessonId);
    }

    await client.query(
      `UPDATE live_classes
          SET title = COALESCE($2, title), starts_at = $3, ends_at = $4,
              meeting_url = $5, lesson_id = $6
        WHERE id = $1`,
      [liveClassId, changes.title?.trim() ?? null, startsAt, endsAt, meetingUrl, lessonId],
    );
    return fetchOne(client, liveClassId);
  });
  log.info(
    {
      event: 'live_class.updated',
      actorId: actor.id,
      courseId,
      liveClassId,
      fields: Object.keys(changes),
    },
    'live class updated',
  );
  return liveClass;
}

export async function cancelLiveClass(
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  { pool, log, now, calls }: LiveClassDeps,
): Promise<LiveClass> {
  const { liveClass, changed } = await inTransaction(pool, async (client) => {
    await authorizeSyllabusCourse(client, actor, courseId, { write: true, log });
    const current = await fetchCurrent(client, courseId, liveClassId);
    const already = current.status === 'cancelled';
    if (!already) {
      if (current.ends_at <= now) {
        throw new ConflictError('A live class that is over cannot be cancelled');
      }
      await client.query(`UPDATE live_classes SET status = 'cancelled' WHERE id = $1`, [
        liveClassId,
      ]);
    }
    return { liveClass: await fetchOne(client, liveClassId), changed: !already };
  });
  if (changed) {
    if (liveClass.inApp && calls) {
      // It is cancelled either way; anyone already in the room is sent out.
      await calls.closeRoom(liveClassId).catch((err: unknown) => {
        log.error({ event: 'live_class.close_failed', liveClassId, err }, 'room not closed');
      });
    }
    log.info(
      { event: 'live_class.cancelled', actorId: actor.id, courseId, liveClassId },
      'live class cancelled',
    );
  }
  return liveClass;
}

export interface TeacherUpcomingClass extends LiveClass {
  course: { id: string; title: string };
}

/** The next scheduled classes in `courseIds`, for the teacher's dashboard. */
export async function listUpcomingForCourses(
  pool: Pool,
  courses: { id: string; title: string }[],
  now: Date,
  limit: number,
): Promise<TeacherUpcomingClass[]> {
  const { rows } = await pool.query<LiveClassRow & { course_id: string }>(
    `${SELECT.replace('SELECT', 'SELECT lc.course_id,')}
      WHERE lc.course_id = ANY($1::uuid[]) AND lc.deleted_at IS NULL
        AND lc.status = 'scheduled' AND lc.ends_at > $2
      ORDER BY lc.starts_at, lc.id LIMIT $3`,
    [courses.map((c) => c.id), now, limit],
  );
  const titles = new Map(courses.map((c) => [c.id, c.title]));
  return rows.map((r) => ({
    ...toLiveClass(r),
    course: { id: r.course_id, title: titles.get(r.course_id)! },
  }));
}
