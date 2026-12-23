import type { FastifyPluginAsync } from 'fastify';
import { APP_NAME, APP_VERSION } from '../../shared/pkg.js';

const startedAt = Date.now();

/** How long one readiness result is reused, so probing can't load the database. */
export const READY_CACHE_MS = 2_000;
/** A dependency that hasn't answered by now counts as down. */
export const READY_TIMEOUT_MS = 3_000;

async function withTimeout(check: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('readiness check timed out')), READY_TIMEOUT_MS);
  });
  try {
    await Promise.race([check, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Health probes. Public — no authentication, and exempt from the global rate
 * limit (which itself needs Redis) so probes are never throttled.
 *
 * - `GET /health`: liveness. The process answers; dependencies aren't checked.
 * - `GET /health/ready`: readiness. 200 when Postgres and Redis both answer,
 *   otherwise 503. Point uptime alerts here. The caller is only told
 *   "unavailable"; which dependency failed is in the log.
 */
export const healthRoutes: FastifyPluginAsync = async (app) => {
  const probe = { config: { access: 'public', rateLimit: false } } as const;

  app.get('/health', probe, async () => ({
    status: 'ok',
    service: APP_NAME,
    version: APP_VERSION,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    timestamp: new Date().toISOString(),
  }));

  async function checkDependencies(): Promise<boolean> {
    const { pool, pingRedis } = app.services;
    const checks = { database: pool.query('SELECT 1'), redis: pingRedis() };
    const results = await Promise.all(
      Object.entries(checks).map(async ([dependency, check]) => {
        try {
          await withTimeout(check);
          return true;
        } catch (err) {
          app.log.error({ err, dependency }, 'readiness check failed');
          return false;
        }
      }),
    );
    return results.every(Boolean);
  }

  // Concurrent and back-to-back probes share one check.
  let latest: { startedAt: number; ready: Promise<boolean> } | undefined;

  app.get('/health/ready', probe, async (_request, reply) => {
    const now = app.services.clock().getTime();
    if (!latest || now - latest.startedAt >= READY_CACHE_MS) {
      latest = { startedAt: now, ready: checkDependencies() };
    }
    const ready = await latest.ready;
    return reply
      .status(ready ? 200 : 503)
      .header('cache-control', 'no-store')
      .send({ status: ready ? 'ok' : 'unavailable' });
  });
};
