/**
 * Change own password (F-108).
 *
 *   1. Throttle: shares the login per-account budget (5 failures / 15 min),
 *      since guessing the current password here is the same attack as
 *      guessing it at login — a hijacked session can't brute-force it.
 *   2. The current password must verify (defeats takeover from a hijacked
 *      session or an unattended screen) → otherwise 400, nothing changes.
 *   3. The new password must pass the F-102 policy and differ from the
 *      current one → otherwise 400 with the list of issues.
 *   4. The new hash and `password_changed_at` are written in one UPDATE,
 *      guarded on the old hash so two concurrent changes can't both win.
 *   5. Decision (2026-12-08): every *other* session is signed out. Sessions
 *      created before `password_changed_at` are rejected by F-105's
 *      middleware; the caller's own session is replaced by a fresh one
 *      created at the same instant, so they stay signed in (and get a new
 *      session id — the old one is destroyed).
 *
 * Nothing here logs a password, and no error contains one.
 */
import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';

import {
  ConflictError,
  InvalidCurrentPasswordError,
  TooManyRequestsError,
  ValidationError,
} from '../../shared/errors.js';
import type { UserRow } from '../users/users.model.js';
import { normalizeEmail } from '../users/users.model.js';
import type { LoginThrottle } from './login-throttle.js';
import { hashPassword, validatePasswordPolicy, verifyPassword } from './password.js';
import type { CreatedSession, SessionStore } from './session.store.js';

export interface ChangePasswordDeps {
  pool: Pool;
  sessions: SessionStore;
  throttle: LoginThrottle;
  log: FastifyBaseLogger;
  clock: () => Date;
}

export interface ChangePasswordInput {
  userId: string;
  /** The session the request came in on; replaced by a new one. */
  sessionId: string | undefined;
  currentPassword: string;
  newPassword: string;
  ip: string;
}

type ChangePasswordRow = Pick<UserRow, 'id' | 'email' | 'full_name' | 'role' | 'password_hash'>;

export async function changePassword(
  deps: ChangePasswordDeps,
  input: ChangePasswordInput,
): Promise<CreatedSession> {
  const { pool, sessions, throttle, log, clock } = deps;

  const { rows } = await pool.query<ChangePasswordRow>(
    `SELECT id, email, full_name, role, password_hash
       FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [input.userId],
  );
  const user = rows[0];
  // F-105 checked the row moments ago; if it's gone now, nothing to change.
  if (!user?.password_hash) throw new InvalidCurrentPasswordError();

  const email = normalizeEmail(user.email);
  const throttled = await throttle.consume(input.ip, email);
  if (!throttled.allowed) {
    log.warn(
      { event: 'auth.password.change_throttled', userId: user.id },
      'password change throttled',
    );
    throw new TooManyRequestsError(throttled.retryAfterSeconds);
  }

  if (!(await verifyPassword(user.password_hash, input.currentPassword))) {
    log.warn(
      { event: 'auth.password.change_failed', reason: 'wrong_current', userId: user.id },
      'password change failed',
    );
    throw new InvalidCurrentPasswordError();
  }
  await throttle.recordSuccess(input.ip, email);

  const issues = validatePasswordPolicy(input.newPassword, {
    email: user.email,
    fullName: user.full_name,
  });
  if (input.newPassword.normalize('NFKC') === input.currentPassword.normalize('NFKC')) {
    issues.push('new password must be different from the current one');
  }
  if (issues.length > 0) {
    log.info(
      { event: 'auth.password.change_failed', reason: 'policy', userId: user.id },
      'password change failed',
    );
    throw new ValidationError(
      issues.map((message) => ({ location: 'body', path: 'newPassword', message })),
      'New password does not meet the password policy',
    );
  }

  const newHash = await hashPassword(input.newPassword);
  const now = clock();
  const updated = await pool.query(
    `UPDATE users SET password_hash = $1, password_changed_at = $2
      WHERE id = $3 AND password_hash = $4 AND deleted_at IS NULL`,
    [newHash, now, user.id, user.password_hash],
  );
  if (updated.rowCount !== 1) {
    // Another change won the race; this request's current password is stale.
    throw new ConflictError('Password was changed by another request. Sign in again.');
  }

  // Same instant as password_changed_at, so F-105 keeps this one and drops
  // every session created before it.
  const session = await sessions.create({ userId: user.id, role: user.role }, now);
  if (input.sessionId) await sessions.destroy(input.sessionId);

  log.info({ event: 'auth.password.changed', userId: user.id }, 'password changed');
  return session;
}
