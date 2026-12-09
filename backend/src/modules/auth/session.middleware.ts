/**
 * Authenticated session middleware (F-105).
 *
 * `resolveSession` runs on every request (an `onRequest` hook in app.ts) and
 * turns the session cookie into `request.user`, or leaves it `null`:
 *
 *   1. No cookie → unauthenticated (no Redis or database work).
 *   2. Session missing → idle-expired (Redis TTL), logged out, or never issued.
 *   3. Past `absoluteExpiresAt` → destroyed, however active it was (D2: 7d).
 *   4. The user is re-read from Postgres every time; anything but an `active`,
 *      non-deleted row destroys the session (invariant 2: deactivation takes
 *      effect on the very next request). Role and status come from that row,
 *      never from the session. A session created before the user's
 *      `password_changed_at` is destroyed too (F-108: a password change signs
 *      out every other device), and so is one created before
 *      `sessions_revoked_at` (F-110: a deactivated-then-reactivated account
 *      doesn't get its old sessions back).
 *   5. Otherwise the idle timeout slides (at most one write per minute).
 *
 * A cookie that doesn't resolve is cleared from the browser. Public routes
 * still answer normally — rejecting is `requireAuth`'s job, so each protected
 * route states its rule explicitly (F-106 adds role guards on top).
 *
 * Errors (Redis or Postgres down) propagate as a 500: fail closed, never
 * "couldn't check, so let it through".
 */
import type { FastifyReply, FastifyRequest } from 'fastify';

import { UnauthorizedError } from '../../shared/errors.js';
import type { UserRow } from '../users/users.model.js';
import { markGuard } from './access-guard.js';
import { clearSessionCookie, sessionCookieName } from './session.cookie.js';
import { SESSION_TOUCH_INTERVAL_SECONDS } from './session.store.js';

type SessionUserRow = Pick<
  UserRow,
  'id' | 'role' | 'status' | 'deleted_at' | 'password_changed_at' | 'sessions_revoked_at'
>;

type Rejection =
  | 'unknown_session'
  | 'absolute_expiry'
  | 'user_missing'
  | 'user_not_active'
  | 'password_changed'
  | 'sessions_revoked';

export async function resolveSession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const cookieName = sessionCookieName();
  const sessionId = request.cookies[cookieName];
  if (!sessionId) return;

  const { sessions, pool, clock } = request.server.services;
  const now = clock();

  const reject = async (reason: Rejection, userId: string | null = null): Promise<void> => {
    if (reason !== 'unknown_session') await sessions.destroy(sessionId);
    clearSessionCookie(reply);
    request.log.info({ event: 'auth.session.rejected', reason, userId }, 'session rejected');
  };

  const session = await sessions.get(sessionId);
  if (!session) return reject('unknown_session');

  if (now.getTime() >= Date.parse(session.absoluteExpiresAt)) {
    return reject('absolute_expiry', session.userId);
  }

  const { rows } = await pool.query<SessionUserRow>(
    `SELECT id, role, status, deleted_at, password_changed_at, sessions_revoked_at
       FROM users WHERE id = $1`,
    [session.userId],
  );
  const user = rows[0];
  if (!user) return reject('user_missing', session.userId);
  if (user.status !== 'active' || user.deleted_at !== null) {
    return reject('user_not_active', user.id);
  }
  if (
    user.password_changed_at !== null &&
    Date.parse(session.createdAt) < user.password_changed_at.getTime()
  ) {
    return reject('password_changed', user.id);
  }
  if (
    user.sessions_revoked_at !== null &&
    Date.parse(session.createdAt) < user.sessions_revoked_at.getTime()
  ) {
    return reject('sessions_revoked', user.id);
  }

  if (now.getTime() - Date.parse(session.lastSeenAt) >= SESSION_TOUCH_INTERVAL_SECONDS * 1000) {
    await sessions.touch(sessionId, session, now);
  }

  request.user = { id: user.id, role: user.role, status: user.status };
}

/**
 * Route guard: 401 unless `resolveSession` produced a user. Add it as a
 * `preHandler` on every route that needs an authenticated caller of any role;
 * use `requireRole(...)` (authorize.ts, F-106) to restrict by role.
 */
export const requireAuth = markGuard(async function requireAuth(
  request: FastifyRequest,
): Promise<void> {
  if (!request.user) throw new UnauthorizedError();
});
