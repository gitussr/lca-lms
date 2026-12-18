import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-501 — Enrollments: a student's access grant to a course (invariant 3).
 *
 * - Only a student can be enrolled: the row carries a constant role column
 *   and a composite FK to `users (id, role)`, as the profiles and
 *   `course_teacher` do.
 * - `status`: `active` (the only status that grants access — F-504),
 *   `suspended`, `completed` or `withdrawn` (F-502 moves between them).
 *   A status change never deletes the row, so progress stays attached.
 * - One live enrollment per student and course: unique among rows that are
 *   not soft-deleted. Re-enrolling someone is a status change (F-502), not a
 *   second row.
 * - No `batch_id` yet: D4 adds a nullable one with batches (F-401).
 * - `enrolled_by`: the admin who enrolled the student.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE enrollments (
      id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      student_id   uuid        NOT NULL,
      student_role text        NOT NULL DEFAULT 'student' CHECK (student_role = 'student'),
      course_id    uuid        NOT NULL REFERENCES courses (id) ON DELETE RESTRICT,
      status       text        NOT NULL DEFAULT 'active',
      enrolled_at  timestamptz NOT NULL DEFAULT now(),
      enrolled_by  uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),
      deleted_at   timestamptz,
      CONSTRAINT enrollments_status_check
        CHECK (status IN ('active', 'suspended', 'completed', 'withdrawn')),
      CONSTRAINT enrollments_student_fkey
        FOREIGN KEY (student_id, student_role) REFERENCES users (id, role)
        ON UPDATE RESTRICT ON DELETE RESTRICT
    );

    -- Also serves lookups by student (its leading column).
    CREATE UNIQUE INDEX enrollments_student_course_key
      ON enrollments (student_id, course_id) WHERE deleted_at IS NULL;
    CREATE INDEX enrollments_course_id_idx
      ON enrollments (course_id) WHERE deleted_at IS NULL;

    CREATE TRIGGER enrollments_set_updated_at
      BEFORE UPDATE ON enrollments
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE enrollments;`);
}
