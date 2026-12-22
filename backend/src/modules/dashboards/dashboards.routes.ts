import type { FastifyPluginAsync } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import { getAdminDashboard } from './admin-dashboard.service.js';
import { adminDashboardResponse, studentDashboardResponse } from './dashboards.schemas.js';
import { getStudentDashboard } from './student-dashboard.service.js';

/**
 * Dashboards (Epic 11): one read per role for its home page. The
 * teacher's (F-1103) follows.
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET /me/dashboard     the signed-in student's home (F-1101)
 *   GET /admin/dashboard  totals and recent activity (F-1102)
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

  app.get(
    '/admin/dashboard',
    {
      preHandler: requireRole('admin'),
      schema: { response: { 200: adminDashboardResponse } },
    },
    async () => getAdminDashboard(app.services.pool),
  );
};
