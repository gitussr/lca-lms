import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
  type RouteOptions,
} from 'fastify';
import type { Pool } from 'pg';

import { getPool } from './db/pool.js';
import { LoginThrottle } from './modules/auth/login-throttle.js';
import { enforceRouteGuards } from './modules/auth/authorize.js';
import { resolveSession } from './modules/auth/session.middleware.js';
import { RedisSessionStore, type SessionStore } from './modules/auth/session.store.js';
import { config } from './shared/config.js';
import { getRedis, pingRedis } from './shared/redis.js';
import { MemoryCounterStore, RedisCounterStore } from './shared/counter-store.js';
import { originCheck } from './shared/origin-check.js';
import { globalRateLimit, RateLimiter } from './shared/rate-limit.js';
import { registerErrorHandler } from './shared/error-handler.js';
import { loggerOptions } from './shared/logger.js';

import { healthRoutes } from './modules/health/health.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { usersRoutes } from './modules/users/users.routes.js';
import { studentsRoutes } from './modules/students/students.routes.js';
import { teachersRoutes } from './modules/teachers/teachers.routes.js';
import { coursesRoutes } from './modules/courses/courses.routes.js';
import { batchesRoutes } from './modules/batches/batches.routes.js';
import { enrollmentRoutes } from './modules/enrollment/enrollment.routes.js';
import { syllabusRoutes } from './modules/syllabus/syllabus.routes.js';
import { lessonsRoutes } from './modules/lessons/lessons.routes.js';
import { VideoStore } from './modules/videos/video.store.js';
import { videosRoutes } from './modules/videos/videos.routes.js';
import { LiveKitCallServer, type CallServer } from './modules/live-classes/call-server.js';
import { liveClassesRoutes } from './modules/live-classes/live-classes.routes.js';
import { dashboardsRoutes } from './modules/dashboards/dashboards.routes.js';
import { progressRoutes } from './modules/progress/progress.routes.js';

const API_PREFIX = '/api/v1';

/** Maximum request body size. Video uploads (F-702) are streamed, with a limit of their own. */
const BODY_LIMIT_BYTES = 1_048_576; // 1 MiB

/**
 * Every domain module exposes a route-registration plugin. Each is mounted at
 * the shared `/api/v1` prefix and owns its own sub-paths (e.g. `/admin/...`,
 * `/me/...`, `/teacher/...` per architecture decision D9). Modules with no
 * endpoints yet register nothing.
 */
const moduleRoutes = [
  healthRoutes,
  authRoutes,
  usersRoutes,
  studentsRoutes,
  teachersRoutes,
  coursesRoutes,
  batchesRoutes,
  enrollmentRoutes,
  syllabusRoutes,
  lessonsRoutes,
  videosRoutes,
  liveClassesRoutes,
  progressRoutes,
  dashboardsRoutes,
];

/**
 * Process-wide dependencies route handlers reach through `app.services`.
 * Production uses the shared Postgres pool and Redis; tests pass their own
 * (a disposable database, in-memory stores) via `buildApp({ services })`.
 */
export interface AppServices {
  pool: Pool;
  sessions: SessionStore;
  loginThrottle: LoginThrottle;
  /** F-1301 request rate limits (Redis; in-memory under NODE_ENV=test). */
  rateLimiter: RateLimiter;
  /** Media server for in-app live classes; null when none is configured. */
  calls: CallServer | null;
  /** Uploaded video files (F-702). `server.ts` calls its `prepare()` before listening. */
  videoStore: VideoStore;
  /** Resolves when Redis answers, rejects when it doesn't (`GET /health/ready`). */
  pingRedis: () => Promise<void>;
  /** Current time. Injectable so session-expiry tests don't have to wait. */
  clock: () => Date;
}

/**
 * Fills in whatever the caller didn't override. Each default is built only
 * when missing, so a test that injects its own stores never touches the real
 * pool or Redis.
 */
function resolveServices(overrides: Partial<AppServices>): AppServices {
  return {
    pool: overrides.pool ?? getPool(),
    sessions: overrides.sessions ?? new RedisSessionStore(getRedis()),
    loginThrottle: overrides.loginThrottle ?? new LoginThrottle(new RedisCounterStore(getRedis())),
    // Tests that don't inject a limiter get a fresh in-memory one per app, so
    // they never need Redis and never share counters.
    rateLimiter:
      overrides.rateLimiter ??
      new RateLimiter(config.isTest ? new MemoryCounterStore() : new RedisCounterStore(getRedis())),
    calls:
      overrides.calls !== undefined
        ? overrides.calls
        : config.liveKit && new LiveKitCallServer(config.liveKit),
    videoStore:
      overrides.videoStore ??
      new VideoStore({ dir: config.videoDir, maxBytes: config.videoMaxMb * 1024 * 1024 }),
    pingRedis: overrides.pingRedis ?? pingRedis,
    clock: overrides.clock ?? (() => new Date()),
  };
}

export interface BuildAppOptions {
  /**
   * Overrides the Fastify logger. Defaults to disabled in tests and the
   * redacting structured logger (`shared/logger.ts`) otherwise. Tests that
   * need to inspect log output pass their own `{ ...loggerOptions, stream }`
   * here rather than relying on the default.
   */
  logger?: FastifyServerOptions['logger'];
  /** Overrides any of the default services (see `AppServices`). */
  services?: Partial<AppServices>;
  /** Called for every route as it is registered (F-1304 checks none is untested). */
  onRoute?: (route: RouteOptions) => void;
}

function trustHops(hops: number): (address: string, hop: number) => boolean {
  return (_address, hop) => hop < hops;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? (config.isTest ? false : loggerOptions),
    // We log one structured line per request ourselves (see the onResponse
    // hook below) instead of Fastify's default two-line request/response log.
    disableRequestLogging: true,
    bodyLimit: BODY_LIMIT_BYTES,
    // Which X-Forwarded-For hops to believe for request.ip (config TRUST_PROXY).
    // A hop count becomes the equivalent trust function (proxy-addr semantics),
    // which Fastify's typings accept where a bare number isn't.
    trustProxy:
      typeof config.trustProxy === 'number' ? trustHops(config.trustProxy) : config.trustProxy,
    requestIdHeader: 'x-request-id',
    genReqId: (req) => {
      const header = req.headers['x-request-id'];
      return typeof header === 'string' && header.length > 0 ? header : randomUUID();
    },
  });

  if (options.onRoute) app.addHook('onRoute', options.onRoute);

  app.decorate('services', resolveServices(options.services ?? {}));

  // Request-scoped context: `null` until the session hook below resolves a user.
  app.decorateRequest('user', null);

  // Echo the correlation id on every response (success and error).
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  // One structured line per request: method, path, status, duration, and the
  // authenticated user (resolved by the session hook). `request.log` is
  // Fastify's per-request child logger, so `reqId` is already bound onto
  // every line it emits — no need to add it again here. The query string is
  // stripped from `path`: it can carry sensitive values (e.g. a reset token)
  // that don't belong in a log line.
  app.addHook('onResponse', async (request, reply) => {
    const statusCode = reply.statusCode;
    const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
    request.log[level](
      {
        method: request.method,
        path: request.url.split('?')[0],
        statusCode,
        durationMs: Math.round(reply.elapsedTime),
        userId: request.user?.id ?? null,
      },
      'request completed',
    );
  });

  await app.register(helmet);
  await app.register(cookie);

  // F-1302 CSRF: reject state-changing requests whose Origin/Referer isn't in
  // CORS_ORIGIN. Before the session hook, so a forged request never touches
  // the session store (not even sliding renewal).
  app.addHook('onRequest', originCheck(config.corsOrigin));

  // F-105: resolve the session cookie into request.user on every request.
  // Routes then opt into `requireAuth` / `requireRole(...)` (modules/auth/authorize.ts).
  app.addHook('onRequest', resolveSession);
  await app.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  registerErrorHandler(app);

  // F-106 default-deny: every /api/v1 route must carry requireAuth /
  // requireRole(...) or be marked config: { access: 'public' }; anything else
  // makes registration (and so boot) fail. Added before the routes so it
  // sees all of them.
  app.addHook('onRoute', enforceRouteGuards(API_PREFIX));

  // F-1301: global per-user / per-IP request limit, after the session is
  // resolved and before validation (so malformed requests count too).
  app.addHook('preValidation', globalRateLimit(API_PREFIX));

  for (const routes of moduleRoutes) {
    await app.register(routes, { prefix: API_PREFIX });
  }

  return app;
}
