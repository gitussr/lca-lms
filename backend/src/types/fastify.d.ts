import 'fastify';
import type { AppServices } from '../app.js';
import type { AuthenticatedUser } from '../shared/auth-context.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Shared dependencies (database pool, session store, throttle). See `buildApp`. */
    services: AppServices;
  }

  interface FastifyRequest {
    /**
     * The authenticated caller, or `null` when the request is unauthenticated.
     * Populated by the session middleware in F-105.
     */
    user: AuthenticatedUser | null;
  }

  interface FastifyContextConfig {
    /**
     * `'public'` exempts a `/api/v1` route from the access-guard requirement
     * (F-106 default-deny, `enforceRouteGuards`). Anything else must have
     * `requireAuth` or `requireRole(...)` in its `preHandler`.
     */
    access?: 'public';
    /** `false` exempts the route from the global rate limit (F-1301). Health checks only. */
    rateLimit?: false;
  }
}
