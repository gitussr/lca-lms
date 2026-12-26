/**
 * Entering and running a live class that is held in the LMS.
 *
 * - Editors (admins, the course's assigned teachers) may enter any time until
 *   the class ends; students during F-803's join window, checked with F-504's
 *   enrollment rule on every request. A student who may not enter gets the
 *   404 of an unknown class; one who is only too early gets a 409.
 * - Known limit: losing the enrollment during a class does not cut a student
 *   off. They can't come back in once they leave.
 * - Tokens are never logged.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool, PoolClient } from 'pg';

import { CallsUnavailableError, ConflictError, NotFoundError } from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import { canStudentAccessCourse } from '../enrollment/access.service.js';
import { authorizeSyllabusCourse, type SyllabusActor } from '../syllabus/subjects.service.js';
import type { CallPass, CallRole, CallServer } from './call-server.js';
import { isJoinOpen, type LiveClassStatus } from './live-classes.rules.js';

export interface CallDeps {
  pool: Pool;
  calls: CallServer | null;
  log: FastifyBaseLogger;
  now: Date;
}

export interface JoinedClass extends CallPass {
  title: string;
  endsAt: string;
}

interface ClassRow {
  course_id: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  status: LiveClassStatus;
  meeting_url: string | null;
}

function available(calls: CallServer | null): CallServer {
  if (!calls) throw new CallsUnavailableError();
  return calls;
}

async function findClass(
  db: Pool | PoolClient,
  liveClassId: string,
): Promise<ClassRow | undefined> {
  const { rows } = await db.query<ClassRow>(
    `SELECT course_id, title, starts_at, ends_at, status, meeting_url
       FROM live_classes WHERE id = $1 AND deleted_at IS NULL`,
    [liveClassId],
  );
  return rows[0];
}

function requireOpen(row: ClassRow, now: Date): void {
  if (row.meeting_url !== null) throw new ConflictError('This class is held on another service');
  if (row.status === 'cancelled') throw new ConflictError('This class was cancelled');
  if (row.ends_at <= now) throw new ConflictError('This class is over');
}

/** The class, if `actor` may run it and it isn't over. */
async function editableClass(
  db: Pool | PoolClient,
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  { log, now, write }: { log: FastifyBaseLogger; now: Date; write: boolean },
): Promise<ClassRow> {
  await authorizeSyllabusCourse(db, actor, courseId, { write, log });
  const row = await findClass(db, liveClassId);
  if (!row || row.course_id !== courseId) throw new NotFoundError('Live class not found');
  requireOpen(row, now);
  return row;
}

/** The class, if the student may be in it now. */
async function attendableClass(
  studentId: string,
  liveClassId: string,
  joinMinutes: number,
  { pool, log, now }: CallDeps,
): Promise<ClassRow> {
  const row = await findClass(pool, liveClassId);
  const access = row && (await canStudentAccessCourse(pool, studentId, row.course_id));
  if (!row || !access?.allowed) {
    const reason = access && !access.allowed ? access.reason : 'LIVE_CLASS_NOT_FOUND';
    log.info(
      { event: 'access.live_class.denied', studentId, liveClassId, reason },
      'live class access denied',
    );
    throw new NotFoundError('Live class not found');
  }
  requireOpen(row, now);
  if (
    !isJoinOpen(
      { status: row.status, startsAt: row.starts_at, endsAt: row.ends_at },
      now,
      joinMinutes,
    )
  ) {
    throw new ConflictError('This class is not open yet');
  }
  return row;
}

async function enter(
  row: ClassRow,
  liveClassId: string,
  person: { id: string; role: CallRole },
  { pool, calls, log }: CallDeps,
): Promise<JoinedClass> {
  const server = available(calls);
  const { rows } = await pool.query<{ full_name: string }>(
    'SELECT full_name FROM users WHERE id = $1',
    [person.id],
  );
  const pass = await server.createPass(liveClassId, {
    ...person,
    name: rows[0]?.full_name ?? '',
  });
  log.info(
    { event: 'live_class.entered', userId: person.id, liveClassId, role: person.role },
    'live class entered',
  );
  return { ...pass, title: row.title, endsAt: row.ends_at.toISOString() };
}

export async function joinAsEditor(
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  deps: CallDeps,
): Promise<JoinedClass> {
  const row = await editableClass(deps.pool, actor, courseId, liveClassId, {
    ...deps,
    write: false,
  });
  return enter(row, liveClassId, { id: actor.id, role: 'teacher' }, deps);
}

export async function joinAsStudent(
  studentId: string,
  liveClassId: string,
  joinMinutes: number,
  deps: CallDeps,
): Promise<JoinedClass> {
  const row = await attendableClass(studentId, liveClassId, joinMinutes, deps);
  return enter(row, liveClassId, { id: studentId, role: 'student' }, deps);
}

export async function setHand(
  studentId: string,
  liveClassId: string,
  raised: boolean,
  joinMinutes: number,
  deps: CallDeps,
): Promise<void> {
  await attendableClass(studentId, liveClassId, joinMinutes, deps);
  await available(deps.calls).setHand(liveClassId, studentId, raised);
}

export async function setSpeaker(
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  userId: string,
  allowed: boolean,
  deps: CallDeps,
): Promise<void> {
  await editableClass(deps.pool, actor, courseId, liveClassId, { ...deps, write: false });
  // Teachers and admins always may speak; changing them would lock a colleague out.
  const { rowCount } = await deps.pool.query(
    'SELECT 1 FROM enrollments WHERE student_id = $1 AND course_id = $2 AND deleted_at IS NULL',
    [userId, courseId],
  );
  if (rowCount !== 1) throw new NotFoundError('Student not found in this course');
  await available(deps.calls).setSpeaker(liveClassId, userId, allowed);
  deps.log.info(
    { event: 'live_class.speaker', actorId: actor.id, liveClassId, studentId: userId, allowed },
    'live class speaker changed',
  );
}

/** Ends the class now, for everyone: it counts as over, and the room is emptied. */
export async function endClass(
  actor: SyllabusActor,
  courseId: string,
  liveClassId: string,
  deps: CallDeps,
): Promise<void> {
  const calls = available(deps.calls);
  await inTransaction(deps.pool, async (client) => {
    await editableClass(client, actor, courseId, liveClassId, { ...deps, write: true });
    // One held early keeps a start before its end.
    await client.query(
      `UPDATE live_classes
          SET ends_at = $2, starts_at = least(starts_at, $2::timestamptz - interval '1 minute')
        WHERE id = $1`,
      [liveClassId, deps.now],
    );
  });
  // After the commit, so nobody sent out can come straight back in.
  await calls.closeRoom(liveClassId);
  deps.log.info(
    { event: 'live_class.ended', actorId: actor.id, courseId, liveClassId },
    'live class ended',
  );
}
