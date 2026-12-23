import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-801 — Live classes: a scheduled meeting for a course, held on an outside
 * service (D6). Only the schedule and the link are stored.
 *
 * - `lesson_id`: the lesson the class is about, optional. The service checks
 *   that it belongs to the same course.
 * - `host_id`: the teacher students should expect, or null when the course
 *   had none.
 * - `status`: `scheduled` or `cancelled`. A cancelled class stays visible;
 *   whether a class is over follows from `ends_at`.
 * - `meeting_url` is sensitive: anyone who has it can usually join.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE live_classes (
      id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      course_id   uuid        NOT NULL REFERENCES courses (id) ON DELETE RESTRICT,
      lesson_id   uuid        REFERENCES lessons (id) ON DELETE RESTRICT,
      host_id     uuid        REFERENCES users (id) ON DELETE RESTRICT,
      title       text        NOT NULL,
      starts_at   timestamptz NOT NULL,
      ends_at     timestamptz NOT NULL,
      meeting_url text        NOT NULL,
      status      text        NOT NULL DEFAULT 'scheduled',
      created_by  uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      deleted_at  timestamptz,
      CONSTRAINT live_classes_title_check
        CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title)),
      CONSTRAINT live_classes_times_check CHECK (ends_at > starts_at),
      CONSTRAINT live_classes_meeting_url_check
        CHECK (meeting_url LIKE 'https://%' AND length(meeting_url) <= 2000),
      CONSTRAINT live_classes_status_check CHECK (status IN ('scheduled', 'cancelled'))
    );

    CREATE INDEX live_classes_course_ends_at_idx
      ON live_classes (course_id, ends_at) WHERE deleted_at IS NULL;

    CREATE TRIGGER live_classes_set_updated_at
      BEFORE UPDATE ON live_classes
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE live_classes;`);
}
