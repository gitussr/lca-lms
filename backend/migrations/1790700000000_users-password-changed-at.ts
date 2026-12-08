import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-108 — Change own password.
 *
 * `password_changed_at` records when the user last changed (or, with F-109,
 * was issued) a password. The session middleware (F-105) rejects any session
 * created before it, which is how a password change signs out every other
 * device without needing a per-user index of sessions in Redis. NULL means
 * "never changed since the account was created": no session is affected.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE users ADD COLUMN password_changed_at timestamptz;`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE users DROP COLUMN password_changed_at;`);
}
