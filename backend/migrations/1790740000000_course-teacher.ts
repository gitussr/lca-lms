import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-302 — Teachers assigned to a course (D3: many-to-many, one primary).
 *
 * A row here is the sole basis for a teacher's content permissions on a
 * course (invariant 4, §5.2), so the rules are enforced by the database:
 *
 * - Only a teacher can be assigned: the row carries a constant role column
 *   and a composite FK to `users (id, role)`, as the profiles do (F-101).
 * - At most one primary teacher per course (partial unique index).
 * - The pair is the primary key; there is no surrogate `id` and no
 *   `deleted_at`. Unassigning deletes the row — access must end with it —
 *   and the change is logged (F-1201 will audit it).
 * - `assigned_by`: the admin who made the assignment.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE course_teacher (
      course_id    uuid        NOT NULL REFERENCES courses (id) ON DELETE RESTRICT,
      teacher_id   uuid        NOT NULL,
      teacher_role text        NOT NULL DEFAULT 'teacher' CHECK (teacher_role = 'teacher'),
      is_primary   boolean     NOT NULL DEFAULT false,
      assigned_by  uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at   timestamptz NOT NULL DEFAULT now(),
      updated_at   timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (course_id, teacher_id),
      CONSTRAINT course_teacher_teacher_fkey
        FOREIGN KEY (teacher_id, teacher_role) REFERENCES users (id, role)
        ON UPDATE RESTRICT ON DELETE RESTRICT
    );

    CREATE UNIQUE INDEX course_teacher_one_primary_key
      ON course_teacher (course_id) WHERE is_primary;
    CREATE INDEX course_teacher_teacher_id_idx ON course_teacher (teacher_id);

    CREATE TRIGGER course_teacher_set_updated_at
      BEFORE UPDATE ON course_teacher
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE course_teacher;`);
}
