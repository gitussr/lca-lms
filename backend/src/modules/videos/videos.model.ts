/** The `lesson_videos` table (F-701), as other modules may read it. */
import type { Pool, PoolClient } from 'pg';

import type { VideoContentType } from './video-file.js';

export interface LessonVideoRow {
  id: string;
  storage_key: string;
  original_filename: string;
  content_type: VideoContentType;
  /** bigint, which pg returns as text. */
  size_bytes: string;
  created_at: Date;
}

/** What an editor sees. The storage key stays on the server. */
export interface LessonVideo {
  id: string;
  filename: string;
  sizeBytes: number;
  uploadedAt: string;
}

export const VIDEO_COLUMNS =
  'id, storage_key, original_filename, content_type, size_bytes, created_at';

export const toLessonVideo = (row: LessonVideoRow): LessonVideo => ({
  id: row.id,
  filename: row.original_filename,
  sizeBytes: Number(row.size_bytes),
  uploadedAt: row.created_at.toISOString(),
});

/** The lesson's live video. Decides nothing about access: the caller must have. */
export async function findLessonVideo(
  db: Pool | PoolClient,
  lessonId: string,
): Promise<LessonVideoRow | null> {
  const { rows } = await db.query<LessonVideoRow>(
    `SELECT ${VIDEO_COLUMNS} FROM lesson_videos WHERE lesson_id = $1 AND deleted_at IS NULL`,
    [lessonId],
  );
  return rows[0] ?? null;
}
