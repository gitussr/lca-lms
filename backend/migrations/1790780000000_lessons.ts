import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-603 — Lessons: the third level of a course's syllabus (§7), under a
 * chapter, and the unit a student opens. Position, title and soft-delete
 * rules are those of chapters (F-602); on top of them:
 *
 * - `body`: the lesson's text, plain text, possibly empty.
 * - `status`: `draft` (the default) or `published`. Only published lessons
 *   are for students.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE lessons (
      id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      chapter_id uuid        NOT NULL REFERENCES chapters (id) ON DELETE RESTRICT,
      title      text        NOT NULL,
      body       text        NOT NULL DEFAULT '',
      status     text        NOT NULL DEFAULT 'draft',
      position   integer     NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      CONSTRAINT lessons_title_check
        CHECK (length(title) BETWEEN 1 AND 200 AND title = btrim(title)),
      CONSTRAINT lessons_body_check CHECK (length(body) <= 50000),
      CONSTRAINT lessons_status_check CHECK (status IN ('draft', 'published'))
    );

    CREATE UNIQUE INDEX lessons_chapter_position_key
      ON lessons (chapter_id, position) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX lessons_chapter_title_key
      ON lessons (chapter_id, lower(title)) WHERE deleted_at IS NULL;

    CREATE TRIGGER lessons_set_updated_at
      BEFORE UPDATE ON lessons
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE lessons;`);
}
