/**
 * Role-based authorization (F-106).
 *
 * Every route under `/api/v1` must say who may call it. Either:
 *
 *   - it is guarded: its `preHandler` includes `requireAuth` or
 *     `requireRole(...)`, or
 *   - it is explicitly public: `config: { access: 'public' }`.
 *
 * `enforceRouteGuards` (an `onRoute` hook in app.ts) refuses to register a
 * route that does neither, so the app fails to boot instead of exposing it
 * (invariant 1: default-deny). A forgotten guard is a startup error, not a
 * review comment.
 *
 *   app.get('/admin/users', { preHandler: requireRole('admin') }, handler);
 *   app.get('/teacher/batches', { preHandler: requireRole('teacher', 'admin') }, handler);
 *
 * Object-level checks (enrollment, ownership — F-504 and later) compose after
 * the role guard in the same array, so they always see an authenticated user
 * whose role already fits:
 *
 *   { preHandler: [requireRole('teacher', 'admin'), requireBatchAccess] }
 */
import type { FastifyRequest, RouteOptions, preHandlerAsyncHookHandler } from 'fastify';

import type { UserRole } from '../../shared/auth-context.js';
import { ForbiddenError, UnauthorizedError } from '../../shared/errors.js';
import { isGuard, markGuard } from './access-guard.js';

const ROLES: readonly UserRole[] = ['admin', 'teacher', 'student'];

/**
 * Route guard: 401 when unauthenticated, 403 when the caller's role isn't one
 * of `allowed`. The role is the one `resolveSession` re-read from the users
 * row on this request, never a value from the client or the session.
 */
export function requireRole(...allowed: [UserRole, ...UserRole[]]): preHandlerAsyncHookHandler {
  if (allowed.length === 0) throw new TypeError('requireRole needs at least one role');
  for (const role of allowed) {
    if (!ROLES.includes(role)) throw new TypeError(`requireRole: unknown role "${String(role)}"`);
  }
  const permitted: ReadonlySet<UserRole> = new Set(allowed);

  return markGuard(async function roleGuard(request: FastifyRequest) {
    const user = request.user;
    if (!user) throw new UnauthorizedError();
    if (!permitted.has(user.role)) {
      // The response stays generic (it doesn't list the roles that would
      // pass); the detail is for the log.
      request.log.warn(
        {
          event: 'auth.forbidden',
          userId: user.id,
          role: user.role,
          allowedRoles: [...permitted],
        },
        'role not permitted',
      );
      throw new ForbiddenError();
    }
  });
}

/** `config.access` value that exempts a route from the guard requirement. */
export const PUBLIC_ACCESS = 'public' as const;

function hasGuard(preHandler: RouteOptions['preHandler']): boolean {
  if (!preHandler) return false;
  const handlers: unknown[] = Array.isArray(preHandler) ? preHandler : [preHandler];
  return handlers.some(isGuard);
}

/**
 * Builds the `onRoute` hook that enforces default-deny for every route whose
 * URL starts with `prefix`. Throws (so registration, and therefore boot,
 * fails) for a route that is neither guarded nor explicitly public.
 */
export function enforceRouteGuards(prefix: string): (route: RouteOptions) => void {
  return (route) => {
    if (route.url !== prefix && !route.url.startsWith(`${prefix}/`)) return;
    if (route.config?.access === PUBLIC_ACCESS) return;
    if (hasGuard(route.preHandler)) return;
    const methods = Array.isArray(route.method) ? route.method.join(',') : route.method;
    throw new Error(
      `Route ${methods} ${route.url} has no access guard. Add preHandler: requireAuth or ` +
        `requireRole(...), or mark it config: { access: 'public' } (F-106 default-deny).`,
    );
  };
}
