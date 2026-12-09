/**
 * Account activation / deactivation (F-110).
 *
 * An admin moves an account between `active` and `inactive`. Nothing is
 * deleted: the row, its profile and everything it links to stay (invariant 9).
 *
 * - Lockout guard (decision): an admin can't change their own status. The
 *   admin performing a deactivation therefore always stays active, so the
 *   last active admin can never be switched off.
 * - Deactivating sets `sessions_revoked_at`. The session middleware already
 *   refuses a non-active user on the very next request (invariant 2); the
 *   timestamp makes sure a later reactivation doesn't revive those sessions.
 * - Activating needs a password on the account (the database enforces
 *   `active ⇒ password_hash`): a `pending` account that never set one gets a
 *   409 instead of a constraint violation; it becomes active through F-109.
 * - Same status again → 200 with nothing changed (idempotent, not re-revoked).
 * - Unknown or soft-deleted user → 404.
 *
 * Read and update run in one transaction with the row locked, so two admins
 * acting at once can't interleave. Each change is logged as
 * `admin.user.status_changed` (structured log until F-1201's audit table).
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import { CannotChangeOwnStatusError, ConflictError, NotFoundError } from '../../shared/errors.js';
import { toPublicUser, type PublicUser, type UserRow } from './users.model.js';

/** The statuses an admin may set. `pending` is only ever a starting state. */
export const SETTABLE_STATUSES = ['active', 'inactive'] as const;
export type SettableStatus = (typeof SETTABLE_STATUSES)[number];

export interface SetAccountStatusInput {
  actor: { id: string; role: string };
  targetId: string;
  status: SettableStatus;
}

export interface SetAccountStatusDeps {
  pool: Pool;
  clock: () => Date;
  log: FastifyBaseLogger;
}

export async function setAccountStatus(
  input: SetAccountStatusInput,
  { pool, clock, log }: SetAccountStatusDeps,
): Promise<PublicUser> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<UserRow>(
      'SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [input.targetId],
    );
    const user = rows[0];
    if (!user) throw new NotFoundError('User not found');

    // Compared with the row's id, not the raw path parameter, so another
    // spelling of the same UUID (upper case) can't slip past the guard.
    if (user.id === input.actor.id) {
      log.warn(
        { event: 'admin.user.status_self_change_refused', actorId: input.actor.id },
        'admin tried to change their own status',
      );
      throw new CannotChangeOwnStatusError();
    }

    if (user.status === input.status) {
      await client.query('COMMIT');
      return toPublicUser(user);
    }

    if (input.status === 'active' && user.password_hash === null) {
      throw new ConflictError(
        'This account has no password yet. It becomes active when the user sets one.',
      );
    }

    const now = clock();
    const { rows: updated } = await client.query<UserRow>(
      `UPDATE users
          SET status = $2,
              sessions_revoked_at = CASE WHEN $2 = 'inactive' THEN $3::timestamptz
                                         ELSE sessions_revoked_at END
        WHERE id = $1
        RETURNING *`,
      [user.id, input.status, now],
    );
    await client.query('COMMIT');
    const after = updated[0];
    if (!after) throw new Error('setAccountStatus: UPDATE returned no row');

    log.info(
      {
        event: 'admin.user.status_changed',
        actorId: input.actor.id,
        targetUserId: user.id,
        targetRole: user.role,
        from: user.status,
        to: after.status,
      },
      'account status changed',
    );
    return toPublicUser(after);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
