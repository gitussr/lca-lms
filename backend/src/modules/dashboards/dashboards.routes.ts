import type { FastifyPluginAsync } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import { studentDashboardResponse } from './dashboards.schemas.js';
import { getStudentDashboard } from './student-dashboard.service.js';

/**
 * Dashboards (Epic 11): one read per role for its home page. Admin (F-1102)
 * and teacher (F-1103) follow.
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET /me/dashboard   the signed-in student's home (F-1101)
 */
export const dashboardsRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/me/dashboard',
    {
      preHandler: requireRole('student'),
      schema: { response: { 200: studentDashboardResponse } },
    },
    async (request) => getStudentDashboard(request.user!.id, app.services.pool),
  );
};
