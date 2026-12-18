import type { FastifyPluginAsync } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import { enrollBodySchema, singleEnrollmentResponse } from './enrollment.schemas.js';
import { enrollStudent, type EnrollInput } from './enrollment.service.js';

/**
 * Enrollment (Epic 5). Registered at the /api/v1 prefix by src/app.ts (D9
 * route groups):
 *
 *   POST /admin/enrollments   enroll a student in a course (F-501)
 *
 * Admin-only. Status changes (F-502), lists (F-503) and the enrollment
 * authorization service (F-504) follow.
 */
export const enrollmentRoutes: FastifyPluginAsync = async (app) => {
  app.post<{ Body: EnrollInput }>(
    '/admin/enrollments',
    {
      preHandler: requireRole('admin'),
      schema: { body: enrollBodySchema, response: { 201: singleEnrollmentResponse } },
    },
    async (request, reply) => {
      const enrollment = await enrollStudent(request.body, request.user!.id, {
        pool: app.services.pool,
        log: request.log,
      });
      return reply.code(201).send({ enrollment });
    },
  );
};
