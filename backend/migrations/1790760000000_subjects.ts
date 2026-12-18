import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-601 — Subjects: the top level of a course's syllabus (§7).
 *
 * - `position`: explicit order within the course, 1..n among live subjects.
 *   Unique among live rows, so two subjects can never tie; a reorder
 *   rewrites positions in two passes (see `reorderSubjects`).
 * - Title unique per course, case-insensitive, among live rows (decision
 *   2026-12-18): a deleted subject's title can be used again.
 * - Soft delete (D7): `deleted_at`; the row stays for chapters (F-602) and
 *   anything that points at it.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE subjects (
      id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      course_id  uuid        NOT NULL REFERENCES courses (id) ON DELETE RESTRICT,
      title      text        NOT NULL,
      position   integer     NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      CONSTRAINT subjects_title_check
        CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title))
    );

    CREATE UNIQUE INDEX subjects_course_position_key
      ON subjects (course_id, position) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX subjects_course_title_key
      ON subjects (course_id, lower(title)) WHERE deleted_at IS NULL;

    CREATE TRIGGER subjects_set_updated_at
      BEFORE UPDATE ON subjects
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE subjects;`);
}
