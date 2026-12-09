import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-110 — Account activation / deactivation.
 *
 * `sessions_revoked_at` records when an admin last deactivated the account.
 * The session middleware (F-105) rejects any session created before it, as it
 * does for `password_changed_at` (F-108). Rejecting non-active users already
 * locks a deactivated account out immediately; this column makes sure that
 * reactivating it later doesn't bring its old sessions back to life. NULL
 * means "never deactivated": no session is affected.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE users ADD COLUMN sessions_revoked_at timestamptz;`);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`ALTER TABLE users DROP COLUMN sessions_revoked_at;`);
}
