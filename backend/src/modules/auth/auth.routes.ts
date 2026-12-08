import type { FastifyPluginAsync } from 'fastify';

import { login, warmDummyHash } from './login.service.js';
import { clearSessionCookie, sessionCookieName, sessionCookieOptions } from './session.cookie.js';

/**
 * Authentication: login, logout, session, GET /me, change/set password (F-103–F-109).
 *
 * Registered at the /api/v1 prefix by src/app.ts; owns `/auth/*` (D9).
 */

interface LoginBody {
  email: string;
  password: string;
}

const loginSchema = {
  body: {
    type: 'object',
    required: ['email', 'password'],
    // Anything else (e.g. a `role`) is stripped by Fastify's default
    // `removeAdditional` before the handler sees it — role comes only from
    // the users row.
    additionalProperties: false,
    properties: {
      email: { type: 'string', minLength: 1, maxLength: 254 },
      // Generous ceiling; verifyPassword refuses >1024 without hashing.
      password: { type: 'string', minLength: 1, maxLength: 1024 },
    },
  },
  response: {
    // Serialized through this allow-list, so nothing else on the object can leak.
    200: {
      type: 'object',
      required: ['user'],
      additionalProperties: false,
      properties: {
        user: {
          type: 'object',
          required: ['id', 'fullName', 'role'],
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            fullName: { type: 'string' },
            role: { type: 'string' },
          },
        },
      },
    },
  },
} as const;

// Both auth routes are reachable without a session (F-106: explicitly public).
const loginRouteOptions = { schema: loginSchema, config: { access: 'public' as const } };

export const authRoutes: FastifyPluginAsync = async (app) => {
  warmDummyHash();

  app.post<{ Body: LoginBody }>('/auth/login', loginRouteOptions, async (request, reply) => {
    const { pool, sessions, loginThrottle, clock } = app.services;
    const cookieName = sessionCookieName();

    const result = await login(
      { pool, sessions, throttle: loginThrottle, log: request.log, clock },
      { email: request.body.email, password: request.body.password, ip: request.ip },
    );

    // Session fixation: whatever session this browser carried before is
    // dropped; the new one always has a fresh, server-generated ID.
    const previous = request.cookies[cookieName];
    if (previous) await sessions.destroy(previous);

    // So the request log line attributes the login to the user (F-005).
    request.user = { id: result.user.id, role: result.user.role, status: 'active' };

    void reply
      .header('cache-control', 'no-store')
      .setCookie(cookieName, result.session.id, sessionCookieOptions());
    return { user: result.user };
  });

  /**
   * F-104: end the caller's session. Deliberately not behind `requireAuth`, so
   * it also works with a stale, expired or forged cookie: whatever the browser
   * presents is destroyed (a no-op if it no longer exists) and the cookie is
   * cleared either way. Always 204 — it never reveals whether a session existed.
   *
   * CSRF: the cookie is `SameSite=Lax`, so browsers don't attach it to a
   * cross-site POST; a forged logout is also low-impact. Origin checks for all
   * state-changing routes arrive with F-1302.
   */
  app.post('/auth/logout', { config: { access: 'public' } }, async (request, reply) => {
    const sessionId = request.cookies[sessionCookieName()];

    // Clear first: even if destroying fails below (store down → 500), the
    // browser still drops its copy of the cookie.
    clearSessionCookie(reply);
    void reply.header('cache-control', 'no-store');

    if (sessionId) await app.services.sessions.destroy(sessionId);

    request.log.info(
      { event: 'auth.logout', userId: request.user?.id ?? null, hadSession: Boolean(sessionId) },
      'logout',
    );
    return reply.code(204).send();
  });
};
