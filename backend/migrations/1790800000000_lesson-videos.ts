import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-701 — Lesson videos: at most one live recorded video per lesson (D5). The
 * file is outside the database; a row is written only once its file is
 * completely stored, so every row is `ready` for now. The status leaves room
 * for processing later.
 *
 * - `storage_key`: the file's generated name. Internal: never sent to clients.
 * - `original_filename`: for display to editors only.
 * - `duration_seconds`: null until something measures it.
 * - `deleted_at`: removed or replaced. The row stays (D7), the file does not.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE lesson_videos (
      id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      lesson_id         uuid        NOT NULL REFERENCES lessons (id) ON DELETE RESTRICT,
      storage_key       text        NOT NULL UNIQUE,
      original_filename text        NOT NULL,
      content_type      text        NOT NULL,
      size_bytes        bigint      NOT NULL,
      duration_seconds  integer,
      status            text        NOT NULL DEFAULT 'ready',
      uploaded_by       uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at        timestamptz NOT NULL DEFAULT now(),
      updated_at        timestamptz NOT NULL DEFAULT now(),
      deleted_at        timestamptz,
      CONSTRAINT lesson_videos_filename_check
        CHECK (length(original_filename) BETWEEN 1 AND 255),
      CONSTRAINT lesson_videos_content_type_check
        CHECK (content_type IN ('video/mp4', 'video/webm')),
      CONSTRAINT lesson_videos_size_check CHECK (size_bytes > 0),
      CONSTRAINT lesson_videos_duration_check CHECK (duration_seconds > 0),
      CONSTRAINT lesson_videos_status_check CHECK (status IN ('ready'))
    );

    CREATE UNIQUE INDEX lesson_videos_lesson_key
      ON lesson_videos (lesson_id) WHERE deleted_at IS NULL;

    CREATE TRIGGER lesson_videos_set_updated_at
      BEFORE UPDATE ON lesson_videos
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE lesson_videos;`);
}
