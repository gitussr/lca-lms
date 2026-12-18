import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import { listStudentCourses } from './access.service.js';
import {
  enrollBodySchema,
  enrollmentIdParamsSchema,
  enrollmentStatusBodySchema,
  singleEnrollmentResponse,
  studentCoursesResponse,
} from './enrollment.schemas.js';
import {
  enrollStudent,
  setEnrollmentStatus,
  type EnrollInput,
  type EnrollmentStatus,
} from './enrollment.service.js';

/**
 * Enrollment (Epic 5). Registered at the /api/v1 prefix by src/app.ts (D9
 * route groups):
 *
 *   POST  /admin/enrollments       enroll a student in a course (F-501)
 *   PATCH /admin/enrollments/:id   set its status; withdrawn = unenrolled (F-502)
 *   GET   /me/courses              the signed-in student's courses (F-504)
 *
 * Admin routes are admin-only. `/me/courses` is student-only and lists
 * exactly what `access.service.ts` allows. Lists (F-503) follow.
 */
export const enrollmentRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = requireRole('admin');
  const deps = (request: FastifyRequest) => ({ pool: app.services.pool, log: request.log });

  app.post<{ Body: EnrollInput }>(
    '/admin/enrollments',
    {
      preHandler: adminOnly,
      schema: { body: enrollBodySchema, response: { 201: singleEnrollmentResponse } },
    },
    async (request, reply) => {
      const enrollment = await enrollStudent(request.body, request.user!.id, deps(request));
      return reply.code(201).send({ enrollment });
    },
  );

  app.patch<{ Params: { id: string }; Body: { status: EnrollmentStatus } }>(
    '/admin/enrollments/:id',
    {
      preHandler: adminOnly,
      schema: {
        params: enrollmentIdParamsSchema,
        body: enrollmentStatusBodySchema,
        response: { 200: singleEnrollmentResponse },
      },
    },
    async (request) => ({
      enrollment: await setEnrollmentStatus(
        request.params.id,
        request.body.status,
        request.user!.id,
        deps(request),
      ),
    }),
  );

  app.get(
    '/me/courses',
    {
      preHandler: requireRole('student'),
      schema: { response: { 200: studentCoursesResponse } },
    },
    async (request) => ({
      courses: await listStudentCourses(app.services.pool, request.user!.id),
    }),
  );
};
