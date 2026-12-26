/**
 * A lesson's recorded video: attach, replace, remove, and open for playback
 * (F-701, F-702, F-703).
 *
 * - Editors are decided by `authorizeLesson`, as for the lesson itself;
 *   students by `requireStudentLessonAccess`, on every request (each seek in
 *   the player is one). There is no link that works without a session, so
 *   nothing to share or to expire.
 * - An upload is authorized before the first byte is stored and again, under
 *   the course lock, before it is attached: it can take an hour, and the
 *   lesson, course or assignment may have changed meanwhile.
 * - One live video per lesson. A new one replaces the old one, whose file is
 *   deleted; the old row stays, marked deleted (D7).
 * - Changes are logged as `video.*` with ids and size, never the file name.
 */
import type { Readable } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import { NotFoundError } from '../../shared/errors.js';
import { inTransaction } from '../../shared/sql.js';
import { requireStudentLessonAccess } from '../enrollment/access.service.js';
import { authorizeLesson } from '../lessons/lessons.service.js';
import type { SyllabusActor } from '../syllabus/subjects.service.js';
import type { VideoStore } from './video.store.js';
import {
  findLessonVideo,
  toLessonVideo,
  VIDEO_COLUMNS,
  type LessonVideo,
  type LessonVideoRow,
} from './videos.model.js';

export interface VideoDeps {
  pool: Pool;
  store: VideoStore;
  log: FastifyBaseLogger;
}

export interface LessonRef {
  chapterId: string;
  lessonId: string;
}

/** After the database no longer names it: a file that stays behind only wastes space. */
async function discard(key: string, { store, log }: VideoDeps): Promise<void> {
  try {
    await store.remove(key);
  } catch (err) {
    log.error({ event: 'video.file.orphaned', storageKey: key, err }, 'video file not removed');
  }
}

export async function uploadVideo(
  actor: SyllabusActor,
  { chapterId, lessonId }: LessonRef,
  upload: { filename: string; length: number; source: Readable },
  deps: VideoDeps,
): Promise<LessonVideo> {
  const { pool, store, log } = deps;
  const authorize = { write: true, log };
  await inTransaction(pool, (client) =>
    authorizeLesson(client, actor, chapterId, lessonId, authorize),
  );
  const stored = await store.save(upload.source, upload.length);

  let result: { video: LessonVideoRow; replaced: string | undefined };
  try {
    result = await inTransaction(pool, async (client) => {
      await authorizeLesson(client, actor, chapterId, lessonId, authorize);
      const old = await client.query<{ storage_key: string }>(
        `UPDATE lesson_videos SET deleted_at = now()
          WHERE lesson_id = $1 AND deleted_at IS NULL RETURNING storage_key`,
        [lessonId],
      );
      const { rows } = await client.query<LessonVideoRow>(
        `INSERT INTO lesson_videos
           (lesson_id, storage_key, original_filename, content_type, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${VIDEO_COLUMNS}`,
        [lessonId, stored.key, upload.filename, stored.contentType, stored.sizeBytes, actor.id],
      );
      return { video: rows[0]!, replaced: old.rows[0]?.storage_key };
    });
  } catch (err) {
    await discard(stored.key, deps);
    throw err;
  }
  if (result.replaced) await discard(result.replaced, deps);
  log.info(
    {
      event: 'video.uploaded',
      actorId: actor.id,
      lessonId,
      videoId: result.video.id,
      sizeBytes: stored.sizeBytes,
      replaced: result.replaced !== undefined,
    },
    'lesson video uploaded',
  );
  return toLessonVideo(result.video);
}

export async function removeVideo(
  actor: SyllabusActor,
  { chapterId, lessonId }: LessonRef,
  deps: VideoDeps,
): Promise<void> {
  const { pool, log } = deps;
  const removed = await inTransaction(pool, async (client) => {
    await authorizeLesson(client, actor, chapterId, lessonId, { write: true, log });
    const { rows } = await client.query<{ id: string; storage_key: string }>(
      `UPDATE lesson_videos SET deleted_at = now()
        WHERE lesson_id = $1 AND deleted_at IS NULL RETURNING id, storage_key`,
      [lessonId],
    );
    if (!rows[0]) throw new NotFoundError('This lesson has no video');
    return rows[0];
  });
  await discard(removed.storage_key, deps);
  log.info(
    { event: 'video.removed', actorId: actor.id, lessonId, videoId: removed.id },
    'lesson video removed',
  );
}

async function openVideo(lessonId: string, { pool, store, log }: VideoDeps) {
  const video = await findLessonVideo(pool, lessonId);
  if (!video) throw new NotFoundError('This lesson has no video');
  const opened = await store.open(video.storage_key);
  if (!opened) {
    log.error({ event: 'video.file.missing', lessonId, videoId: video.id }, 'video file missing');
    throw new NotFoundError('This lesson has no video');
  }
  return { ...opened, contentType: video.content_type };
}

export type OpenVideo = Awaited<ReturnType<typeof openVideo>>;

export async function openVideoAsEditor(
  actor: SyllabusActor,
  { chapterId, lessonId }: LessonRef,
  deps: VideoDeps,
): Promise<OpenVideo> {
  await authorizeLesson(deps.pool, actor, chapterId, lessonId, { write: false, log: deps.log });
  return openVideo(lessonId, deps);
}

export async function openVideoAsStudent(
  studentId: string,
  lessonId: string,
  deps: VideoDeps,
): Promise<OpenVideo> {
  await requireStudentLessonAccess(deps.pool, studentId, lessonId, deps.log);
  return openVideo(lessonId, deps);
}
