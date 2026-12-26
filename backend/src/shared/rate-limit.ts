/**
 * Request rate limiting (F-1301).
 *
 * Two layers, both fixed-window counters in Redis (`RedisCounterStore`), so
 * the limits hold across every app instance:
 *
 * - **Global** — every `/api/v1` request, keyed by the signed-in user, or by
 *   client IP when anonymous. Keying signed-in traffic by user means a
 *   classroom behind one NAT address doesn't share a single budget.
 * - **Per route** — stricter limits on credential endpoints (login,
 *   change-password, set-password) and video uploads, added with
 *   `rateLimit(...)` in the route's `preValidation`.
 *
 * Both run in `preValidation`: after the session is resolved (so the user is
 * known) and the body is parsed (so login can key on the email), but before
 * schema validation — malformed requests are counted too, so they can't be
 * used to hammer the server for free.
 *
 * Over the limit → 429 `TOO_MANY_REQUESTS` with `Retry-After` (seconds until
 * the window resets). These count *requests*; the F-103 login throttle,
 * which counts *failures* per account, still applies on top.
 *
 * Fails closed: if Redis is down the request is a 500, as it already is for
 * sessions. `GET /health` opts out (`config: { rateLimit: false }`) so load
 * balancer probes are never throttled.
 */
import { createHash } from 'node:crypto';

import type { FastifyRequest, preValidationAsyncHookHandler } from 'fastify';

import type { CounterStore } from './counter-store.js';
import { TooManyRequestsError } from './errors.js';

export interface RateLimitRule {
  /** Stable identifier: part of the counter key and of the log line. */
  name: string;
  /** Requests allowed per window. */
  max: number;
  windowSeconds: number;
}

const MINUTE = 60;

/** The limits in force. Tests use these values rather than restating them. */
export const RATE_LIMITS = {
  /** Every signed-in user, across all routes. */
  globalUser: { name: 'global-user', max: 600, windowSeconds: MINUTE },
  /** Every anonymous client IP, across all routes. Generous: classrooms share a NAT. */
  globalIp: { name: 'global-ip', max: 300, windowSeconds: MINUTE },
  /** Login attempts per client IP (a class of students signing in at once must fit). */
  loginIp: { name: 'login-ip', max: 100, windowSeconds: MINUTE },
  /** Login attempts per account (email), from anywhere. */
  loginAccount: { name: 'login-account', max: 10, windowSeconds: MINUTE },
  /** Change-password requests per signed-in user. */
  changePassword: { name: 'change-password', max: 10, windowSeconds: 15 * MINUTE },
  /** Set-password (F-109 link) requests per client IP. */
  setPasswordIp: { name: 'set-password-ip', max: 20, windowSeconds: 15 * MINUTE },
  /** Video uploads (F-702) per signed-in user, failed ones included. */
  videoUpload: { name: 'video-upload', max: 30, windowSeconds: 15 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

const KEY_PREFIX = 'rate:';

/** Hash a key part that might be personal data (an email) before it reaches Redis. */
export function hashedKey(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class RateLimiter {
  constructor(private readonly counters: CounterStore) {}

  /** Counts one request against `rule` for `key`. */
  async hit(
    rule: RateLimitRule,
    key: string,
  ): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
    const { count, ttlSeconds } = await this.counters.increment(
      `${KEY_PREFIX}${rule.name}:${key}`,
      rule.windowSeconds,
    );
    return count > rule.max
      ? { allowed: false, retryAfterSeconds: Math.max(1, ttlSeconds) }
      : { allowed: true };
  }
}

async function enforce(request: FastifyRequest, rule: RateLimitRule, key: string): Promise<void> {
  const result = await request.server.services.rateLimiter.hit(rule, key);
  if (result.allowed) return;
  request.log.warn(
    {
      event: 'rate_limit.exceeded',
      rule: rule.name,
      userId: request.user?.id ?? null,
      ip: request.ip,
    },
    'rate limit exceeded',
  );
  throw new TooManyRequestsError(result.retryAfterSeconds);
}

/**
 * A route-level limit. `keyOf` picks what to count by; returning `null` skips
 * the rule for this request (e.g. no email in a malformed login body — the
 * global limit still counted it).
 */
export function rateLimit(
  rule: RateLimitRule,
  keyOf: (request: FastifyRequest) => string | null,
): preValidationAsyncHookHandler {
  return async function routeRateLimit(request) {
    const key = keyOf(request);
    if (key !== null) await enforce(request, rule, key);
  };
}

/** Keys a rule by client IP. */
export const byIp = (request: FastifyRequest): string => `ip:${request.ip}`;

/** Keys a rule by the signed-in user; anonymous requests skip it. */
export const byUser = (request: FastifyRequest): string | null =>
  request.user ? `user:${request.user.id}` : null;

/**
 * Builds the app-wide `preValidation` hook for every route whose URL starts
 * with `prefix`, except those with `config: { rateLimit: false }`.
 */
export function globalRateLimit(prefix: string): preValidationAsyncHookHandler {
  return async function globalRateLimitHook(request) {
    // The raw path, not the route pattern, so unmatched /api/v1 paths (404s) count too.
    const path = request.url.split('?')[0] ?? '';
    if (path !== prefix && !path.startsWith(`${prefix}/`)) return;
    if (request.routeOptions.config.rateLimit === false) return;
    if (request.user) await enforce(request, RATE_LIMITS.globalUser, `user:${request.user.id}`);
    else await enforce(request, RATE_LIMITS.globalIp, `ip:${request.ip}`);
  };
}
