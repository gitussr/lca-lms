/**
 * CSRF protection (F-1302): an Origin check on every state-changing request.
 *
 * Decision (2026-12-09): strict Origin/Referer verification plus the
 * `SameSite=Lax` session cookie, rather than a synchronizer token. The SPA
 * and API share a site, so the browser already tells us where a request came
 * from; a token would add server state and frontend plumbing for no extra
 * protection against a modern browser (OWASP CSRF Cheat Sheet, "Verifying
 * Origin With Standard Headers").
 *
 * Rules, for every method other than GET / HEAD / OPTIONS:
 *
 * - `Origin` present → it must be one of `CORS_ORIGIN`. The literal `null`
 *   (sandboxed iframes, `data:` pages, some redirects) is never allowed.
 * - `Origin` absent → fall back to `Referer`; its origin must be allowed.
 * - Neither present → rejected. Every current browser sends `Origin` on a
 *   non-GET fetch, so a request without either is not our SPA. Scripts and
 *   tools that call the API must send an allowed `Origin` themselves.
 *
 * A rejection is 403 `ORIGIN_NOT_ALLOWED` plus a `csrf.rejected` warn log.
 * The hook runs in `onRequest` *before* the session is resolved, so a forged
 * request never touches the session store (not even sliding renewal), the
 * rate limiter, or a handler. It covers every path, including unknown ones.
 *
 * Safe methods are exempt, which is why they must stay side-effect free:
 * a GET route must never change state (logout, for example, is POST-only).
 */
import type { FastifyRequest, onRequestAsyncHookHandler } from 'fastify';

import { AppError } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** A 403 with its own code, so clients and logs can tell it from a role 403. */
export class OriginNotAllowedError extends AppError {
  constructor() {
    super(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
  }
}

/** The origin (`scheme://host[:port]`) of a URL, or `null` if it doesn't parse. */
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

function header(request: FastifyRequest, name: 'origin' | 'referer'): string | undefined {
  const value = request.headers[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

type Verdict =
  | { allowed: true }
  | { allowed: false; reason: 'origin-mismatch' | 'referer-mismatch' | 'missing' };

export function checkOrigin(request: FastifyRequest, allowed: ReadonlySet<string>): Verdict {
  if (SAFE_METHODS.has(request.method)) return { allowed: true };

  const origin = header(request, 'origin');
  if (origin !== undefined) {
    // Compare exactly: `Origin` is already serialized as scheme://host[:port].
    return allowed.has(origin) ? { allowed: true } : { allowed: false, reason: 'origin-mismatch' };
  }

  const referer = header(request, 'referer');
  if (referer !== undefined) {
    const refererOrigin = originOf(referer);
    return refererOrigin !== null && allowed.has(refererOrigin)
      ? { allowed: true }
      : { allowed: false, reason: 'referer-mismatch' };
  }

  return { allowed: false, reason: 'missing' };
}

/** Global `onRequest` hook enforcing the rules above against `allowedOrigins`. */
export function originCheck(allowedOrigins: readonly string[]): onRequestAsyncHookHandler {
  const allowed = new Set(allowedOrigins);
  return async function verifyOrigin(request) {
    const verdict = checkOrigin(request, allowed);
    if (verdict.allowed) return;
    request.log.warn(
      {
        event: 'csrf.rejected',
        reason: verdict.reason,
        method: request.method,
        path: request.url.split('?')[0],
        // The claimed origin only — never the full Referer, which can carry a
        // query string (e.g. a reset token) that doesn't belong in a log.
        origin: header(request, 'origin') ?? null,
        ip: request.ip,
      },
      'cross-origin state-changing request rejected',
    );
    throw new OriginNotAllowedError();
  };
}
