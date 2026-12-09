import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-301 — Courses.
 *
 * - `status`: `draft` (new courses; invisible to students), `published`
 *   (F-303 moves a course there and back) or `archived` (hidden, kept).
 *   Per D7 a course is archived through its status rather than `deleted_at`;
 *   `archived_at` records when, and the CHECK keeps the two in step.
 * - `slug`: URL-safe identifier — lower-case letters, digits and single
 *   hyphens, 3–80 characters — unique across all courses, archived ones
 *   included, so an old link can never start pointing at a different course.
 * - `created_by`: the admin who created it (audit; users are never
 *   hard-deleted, so `ON DELETE RESTRICT`).
 * - No hard delete: a course row is kept for its enrollments and history
 *   (invariant 9).
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE courses (
      id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      title        text        NOT NULL,
      slug         text        NOT NULL,
      description  text,
      status       text        NOT NULL DEFAULT 'draft',
      created_by   uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),
      archived_at  timestamptz,
      CONSTRAINT courses_slug_key UNIQUE (slug),
      CONSTRAINT courses_slug_format_check
        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 3 AND 80),
      CONSTRAINT courses_title_check
        CHECK (title = btrim(title) AND char_length(title) BETWEEN 1 AND 200),
      CONSTRAINT courses_description_check
        CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 5000),
      CONSTRAINT courses_status_check
        CHECK (status IN ('draft', 'published', 'archived')),
      CONSTRAINT courses_archived_at_check
        CHECK ((status = 'archived') = (archived_at IS NOT NULL))
    );

    CREATE INDEX courses_status_created_at_idx ON courses (status, created_at DESC);

    CREATE TRIGGER courses_set_updated_at
      BEFORE UPDATE ON courses
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE courses;`);
}
