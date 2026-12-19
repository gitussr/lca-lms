import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-602 — Chapters: the second level of a course's syllabus (§7), under a
 * subject. Same rules as subjects (F-601):
 *
 * - `position`: explicit order within the subject, 1..n among live chapters,
 *   unique among live rows (reorders rewrite positions in two passes).
 * - Title unique per subject, case-insensitive, among live rows.
 * - Soft delete (D7). A chapter never moves to another subject, so the
 *   owning course is always reached through `subject_id` (invariant 4).
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE chapters (
      id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      subject_id uuid        NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
      title      text        NOT NULL,
      position   integer     NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      CONSTRAINT chapters_title_check
        CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title))
    );

    CREATE UNIQUE INDEX chapters_subject_position_key
      ON chapters (subject_id, position) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX chapters_subject_title_key
      ON chapters (subject_id, lower(title)) WHERE deleted_at IS NULL;

    CREATE TRIGGER chapters_set_updated_at
      BEFORE UPDATE ON chapters
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE chapters;`);
}
