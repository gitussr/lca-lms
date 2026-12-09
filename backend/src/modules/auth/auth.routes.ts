import type { FastifyPluginAsync } from 'fastify';

import { UnauthorizedError } from '../../shared/errors.js';
import { byIp, byUser, hashedKey, RATE_LIMITS, rateLimit } from '../../shared/rate-limit.js';
import { normalizeEmail } from '../users/users.model.js';
import { changePassword } from './change-password.service.js';
import { login, warmDummyHash } from './login.service.js';
import { getMe } from './me.service.js';
import { setPasswordWithLink } from './set-password.service.js';
import { requireAuth } from './session.middleware.js';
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

/**
 * F-107 response schema. Fastify serializes with it, so only the properties
 * listed here can leave the server: a second allow-list behind
 * `toPublicUser`, in case a future change puts more on the object.
 */
const meSchema = {
  response: {
    200: {
      type: 'object',
      required: ['user', 'profile'],
      additionalProperties: false,
      properties: {
        user: {
          type: 'object',
          required: ['id', 'email', 'fullName', 'role', 'status', 'createdAt', 'updatedAt'],
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            email: { type: 'string' },
            fullName: { type: 'string' },
            role: { type: 'string' },
            status: { type: 'string' },
            createdAt: { type: 'string' },
            updatedAt: { type: 'string' },
          },
        },
        profile: {
          type: ['object', 'null'],
          additionalProperties: false,
          properties: { phone: { type: ['string', 'null'] } },
        },
      },
    },
  },
} as const;

interface ChangePasswordBody {
  currentPassword: string;
  newPassword: string;
}

const changePasswordSchema = {
  body: {
    type: 'object',
    required: ['currentPassword', 'newPassword'],
    additionalProperties: false,
    properties: {
      // Same generous ceiling as login; the policy (≤128) is checked in the service.
      currentPassword: { type: 'string', minLength: 1, maxLength: 1024 },
      newPassword: { type: 'string', minLength: 1, maxLength: 1024 },
    },
  },
} as const;

interface SetPasswordBody {
  token: string;
  newPassword: string;
}

const setPasswordSchema = {
  body: {
    type: 'object',
    required: ['token', 'newPassword'],
    // Anything else (a user id, an email) is stripped: the token alone says whose password this is.
    additionalProperties: false,
    properties: {
      token: { type: 'string', minLength: 1, maxLength: 128 },
      newPassword: { type: 'string', minLength: 1, maxLength: 1024 },
    },
  },
} as const;

// Login and logout are reachable without a session (F-106: explicitly public).
const loginRouteOptions = {
  schema: loginSchema,
  config: { access: 'public' as const },
  // F-1301: per IP, and per account so one email can't be hammered from many IPs.
  preValidation: [
    rateLimit(RATE_LIMITS.loginIp, byIp),
    rateLimit(RATE_LIMITS.loginAccount, (request) => {
      const email = (request.body as { email?: unknown } | undefined)?.email;
      return typeof email === 'string' ? `account:${hashedKey(normalizeEmail(email))}` : null;
    }),
  ],
};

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
   * CSRF: rejected up front by the F-1302 Origin check (shared/origin-check.ts);
   * the `SameSite=Lax` cookie also stays off cross-site POSTs.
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

  /**
   * F-107: the caller's own profile and role. Only ever the caller's record:
   * the id comes from the session, and the route takes no parameters.
   * `no-store` so a shared browser or proxy never caches someone's profile.
   */
  app.get('/auth/me', { preHandler: requireAuth, schema: meSchema }, async (request, reply) => {
    void reply.header('cache-control', 'no-store');
    // requireAuth guarantees a user; the row can still vanish (soft-deleted)
    // between the session check and this read — treat that as signed out.
    const me = await getMe(app.services.pool, request.user!.id);
    if (!me) throw new UnauthorizedError();
    return me;
  });

  /**
   * F-108: change the caller's own password. Requires the current password.
   * Signs out every other session; the caller's session is rotated (new id,
   * new cookie) so they stay signed in on this device.
   *
   * CSRF: the F-1302 Origin check and SameSite=Lax both apply, and the request
   * needs the current password anyway.
   */
  app.post<{ Body: ChangePasswordBody }>(
    '/auth/change-password',
    {
      preHandler: requireAuth,
      // Runs before requireAuth: anonymous calls skip it (byUser) and get the 401.
      preValidation: rateLimit(RATE_LIMITS.changePassword, byUser),
      schema: changePasswordSchema,
    },
    async (request, reply) => {
      void reply.header('cache-control', 'no-store');
      const { pool, sessions, loginThrottle, clock } = app.services;
      const session = await changePassword(
        { pool, sessions, throttle: loginThrottle, log: request.log, clock },
        {
          userId: request.user!.id,
          sessionId: request.cookies[sessionCookieName()],
          currentPassword: request.body.currentPassword,
          newPassword: request.body.newPassword,
          ip: request.ip,
        },
      );
      void reply.setCookie(sessionCookieName(), session.id, sessionCookieOptions());
      return reply.code(204).send();
    },
  );

  /**
   * F-109: set a password with an admin-issued link. Public — the token is
   * the credential. Activates a pending account and signs out every existing
   * session; it doesn't sign the caller in. A bad link of any kind gets the
   * same 400, so nothing about accounts or links leaks.
   */
  app.post<{ Body: SetPasswordBody }>(
    '/auth/set-password',
    {
      config: { access: 'public' },
      preValidation: rateLimit(RATE_LIMITS.setPasswordIp, byIp),
      schema: setPasswordSchema,
    },
    async (request, reply) => {
      void reply.header('cache-control', 'no-store');
      await setPasswordWithLink(
        { token: request.body.token, newPassword: request.body.newPassword },
        { pool: app.services.pool, clock: app.services.clock, log: request.log },
      );
      return reply.code(204).send();
    },
  );
};
