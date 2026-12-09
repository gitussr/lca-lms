import type { ColumnDefinitions, MigrationBuilder } from 'node-pg-migrate';

export const shorthands: ColumnDefinitions | undefined = undefined;

/**
 * F-109 — Admin-issued set-password links.
 *
 * One row per link an admin issues. Only the SHA-256 of the token is stored:
 * the token itself is 256 random bits, shown to the admin once and never
 * kept, so a database leak yields no usable link (a fast hash is enough for a
 * secret with that much entropy; argon2 is for human-chosen passwords).
 *
 * - `used_at`    — set when the link sets a password; a used link never works again.
 * - `revoked_at` — set when a newer link is issued for the same user, so only
 *                  the latest link works.
 * - At most one live link per user (partial unique index).
 *
 * Rows are kept after use (who issued a link for whom, and when, is audit
 * history — invariant 9); `ON DELETE RESTRICT` because users are never
 * hard-deleted. No `deleted_at`: a link is not an academic entity, and
 * `used_at` / `revoked_at` already retire it.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`
    CREATE TABLE password_set_tokens (
      id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      token_hash  text        NOT NULL,
      created_by  uuid        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      expires_at  timestamptz NOT NULL,
      used_at     timestamptz,
      revoked_at  timestamptz,
      CONSTRAINT password_set_tokens_token_hash_key UNIQUE (token_hash),
      CONSTRAINT password_set_tokens_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
      CONSTRAINT password_set_tokens_expiry_check CHECK (expires_at > created_at)
    );

    CREATE UNIQUE INDEX password_set_tokens_one_live_per_user
      ON password_set_tokens (user_id)
      WHERE used_at IS NULL AND revoked_at IS NULL;

    CREATE TRIGGER password_set_tokens_set_updated_at
      BEFORE UPDATE ON password_set_tokens
      FOR EACH ROW
      EXECUTE FUNCTION set_updated_at();
  `);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.sql(`DROP TABLE password_set_tokens;`);
}
