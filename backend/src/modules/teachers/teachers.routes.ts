import type { FastifyPluginAsync } from 'fastify';

import { registerAccountRoutes } from '../users/accounts.routes.js';

/**
 * Admin teacher management (F-202); teacher self-profile (F-204).
 *
 * Registered at the /api/v1 prefix by src/app.ts: `/admin/teachers...` —
 * the same five routes as students, documented in `users/accounts.routes.ts`.
 * A teacher account is role `teacher` only: nothing here can create or
 * promote to `admin` (invariant, §5.2) — the role is fixed by the route, never
 * read from the request.
 */
export const teachersRoutes: FastifyPluginAsync = async (app) => {
  registerAccountRoutes(app, 'teacher');
};
