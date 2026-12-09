/**
 * Admin-issued set-password links (F-109).
 *
 * There is no email provider yet (self-service reset is F-1101), so an admin
 * issues a link and hands it over themselves. The same link serves a new
 * `pending` account (first password) and a locked-out user (reset).
 *
 * Issue (`issueSetPasswordLink`, admin only):
 *   - 256-bit random token, base64url. Only its SHA-256 is stored; the token
 *     is returned once and never logged.
 *   - Valid for `SET_PASSWORD_LINK_TTL_HOURS`; issuing a new link revokes any
 *     older one for that user, so only the latest works.
 *   - Not for the admin's own account (they use change-password), not for an
 *     archived account (404) and not for an `inactive` one (409: reactivate
 *     first — a link must never be a way round a deactivation).
 *
 * Use (`setPasswordWithLink`, public):
 *   - Unknown, used, revoked or expired token, or an account that is now
 *     archived or inactive → one generic 400 `INVALID_SET_PASSWORD_LINK`.
 *   - The new password must pass the F-102 policy → 400 with the issues; the
 *     link is NOT used up by a rejected password, so the user can retry.
 *   - In one transaction, with the token row locked: password hash +
 *     `password_changed_at` (signs out every existing session, F-108), a
 *     `pending` account becomes `active`, and the link is marked used. A
 *     second use — even a concurrent one — finds it used.
 *   - The user is not signed in by this; they sign in with the new password.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import {
  CannotResetOwnPasswordError,
  ConflictError,
  InvalidSetPasswordLinkError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors.js';
import type { UserRow } from '../users/users.model.js';
import { hashPassword, validatePasswordPolicy } from './password.js';

export const SET_PASSWORD_LINK_TTL_HOURS = 72;

/** 32 random bytes → 43 base64url characters. */
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface SetPasswordDeps {
  pool: Pool;
  clock: () => Date;
  log: FastifyBaseLogger;
}

export interface IssuedLink {
  /** The secret. Returned to the admin once; only its hash is stored. */
  token: string;
  expiresAt: Date;
}

export async function issueSetPasswordLink(
  input: { actorId: string; targetId: string },
  { pool, clock, log }: SetPasswordDeps,
): Promise<IssuedLink> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<Pick<UserRow, 'id' | 'role' | 'status'>>(
      'SELECT id, role, status FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [input.targetId],
    );
    const user = rows[0];
    if (!user) throw new NotFoundError('User not found');
    // Compared with the row's id, so another spelling of the same UUID can't slip past.
    if (user.id === input.actorId) throw new CannotResetOwnPasswordError();
    if (user.status === 'inactive') {
      throw new ConflictError(
        'This account is deactivated. Activate it before issuing a set-password link.',
      );
    }

    const now = clock();
    const expiresAt = new Date(now.getTime() + SET_PASSWORD_LINK_TTL_HOURS * 3_600_000);
    const token = randomBytes(TOKEN_BYTES).toString('base64url');

    // Only the latest link works. The user row is locked above, so two admins
    // issuing at once are serialized and the one-live-link index always holds.
    const revoked = await client.query(
      `UPDATE password_set_tokens SET revoked_at = $2
        WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [user.id, now],
    );
    await client.query(
      `INSERT INTO password_set_tokens (user_id, token_hash, created_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, hashToken(token), input.actorId, now, expiresAt],
    );
    await client.query('COMMIT');

    log.info(
      {
        event: 'admin.user.password_link_issued',
        actorId: input.actorId,
        targetUserId: user.id,
        targetRole: user.role,
        replacedLinks: revoked.rowCount ?? 0,
        expiresAt: expiresAt.toISOString(),
      },
      'set-password link issued',
    );
    return { token, expiresAt };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

interface TokenUserRow {
  token_id: string;
  expires_at: Date;
  used_at: Date | null;
  revoked_at: Date | null;
  user_id: string;
  email: string;
  full_name: string;
  status: UserRow['status'];
  deleted_at: Date | null;
}

export async function setPasswordWithLink(
  input: { token: string; newPassword: string },
  { pool, clock, log }: SetPasswordDeps,
): Promise<void> {
  // A malformed token can't match anything: skip the database.
  if (!TOKEN_PATTERN.test(input.token)) {
    log.info({ event: 'auth.set_password.failed', reason: 'malformed' }, 'set-password failed');
    throw new InvalidSetPasswordLinkError();
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<TokenUserRow>(
      `SELECT t.id AS token_id, t.expires_at, t.used_at, t.revoked_at,
              u.id AS user_id, u.email, u.full_name, u.status, u.deleted_at
         FROM password_set_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1
          FOR UPDATE OF t, u`,
      [hashToken(input.token)],
    );
    const row = rows[0];
    const now = clock();
    const reason = !row
      ? 'unknown'
      : row.used_at
        ? 'used'
        : row.revoked_at
          ? 'revoked'
          : row.expires_at.getTime() <= now.getTime()
            ? 'expired'
            : row.deleted_at || row.status === 'inactive'
              ? 'account_unavailable'
              : null;
    if (!row || reason) {
      log.warn(
        { event: 'auth.set_password.failed', reason, userId: row?.user_id ?? null },
        'set-password failed',
      );
      throw new InvalidSetPasswordLinkError();
    }

    const issues = validatePasswordPolicy(input.newPassword, {
      email: row.email,
      fullName: row.full_name,
    });
    if (issues.length > 0) {
      log.info(
        { event: 'auth.set_password.failed', reason: 'policy', userId: row.user_id },
        'set-password failed',
      );
      throw new ValidationError(
        issues.map((message) => ({ location: 'body', path: 'newPassword', message })),
        'New password does not meet the password policy',
      );
    }

    const newHash = await hashPassword(input.newPassword);
    await client.query(
      `UPDATE users
          SET password_hash = $2,
              password_changed_at = $3,
              status = CASE WHEN status = 'pending' THEN 'active' ELSE status END
        WHERE id = $1`,
      [row.user_id, newHash, now],
    );
    await client.query('UPDATE password_set_tokens SET used_at = $2 WHERE id = $1', [
      row.token_id,
      now,
    ]);
    await client.query('COMMIT');

    log.info(
      {
        event: 'auth.set_password.succeeded',
        userId: row.user_id,
        wasPending: row.status === 'pending',
      },
      'password set with link',
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
