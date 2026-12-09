import type { FastifyPluginAsync } from 'fastify';

import { registerAccountRoutes } from '../users/accounts.routes.js';

/**
 * Admin student management (F-201). The student self-profile (F-203) is
 * `GET/PATCH /me/profile` in `users/own-profile.routes.ts`, shared with teachers.
 *
 * Registered at the /api/v1 prefix by src/app.ts: `/admin/students...` —
 * the five routes are documented in `users/accounts.routes.ts`.
 */
export const studentsRoutes: FastifyPluginAsync = async (app) => {
  registerAccountRoutes(app, 'student');
};
