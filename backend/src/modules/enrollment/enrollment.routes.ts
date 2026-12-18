import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import { listStudentCourses } from './access.service.js';
import {
  courseIdParamsSchema,
  enrollBodySchema,
  enrollmentListQuerySchema,
  enrollmentPageResponse,
  rosterQuerySchema,
  rosterResponse,
  enrollmentIdParamsSchema,
  enrollmentStatusBodySchema,
  singleEnrollmentResponse,
  studentCoursesResponse,
} from './enrollment.schemas.js';
import {
  enrollStudent,
  listCourseRoster,
  listEnrollments,
  setEnrollmentStatus,
  type EnrollmentListQuery,
  type RosterQuery,
  type EnrollInput,
  type EnrollmentStatus,
} from './enrollment.service.js';

/**
 * Enrollment (Epic 5). Registered at the /api/v1 prefix by src/app.ts (D9
 * route groups):
 *
 *   POST  /admin/enrollments       enroll a student in a course (F-501)
 *   PATCH /admin/enrollments/:id   set its status; withdrawn = unenrolled (F-502)
 *   GET   /admin/enrollments       list: ?courseId=&studentId=&status=&page=&pageSize= (F-503)
 *   GET   /teacher/courses/:id/students   roster of an assigned course (F-503)
 *   GET   /me/courses              the signed-in student's courses (F-504)
 *
 * Admin routes are admin-only. The roster is teacher-only and scoped by
 * `course_teacher`. `/me/courses` is student-only and lists exactly what
 * `access.service.ts` allows.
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

  app.get<{ Querystring: EnrollmentListQuery }>(
    '/admin/enrollments',
    {
      preHandler: adminOnly,
      schema: { querystring: enrollmentListQuerySchema, response: { 200: enrollmentPageResponse } },
    },
    async (request) => listEnrollments(request.query, deps(request)),
  );

  app.get<{ Params: { id: string }; Querystring: RosterQuery }>(
    '/teacher/courses/:id/students',
    {
      preHandler: requireRole('teacher'),
      schema: {
        params: courseIdParamsSchema,
        querystring: rosterQuerySchema,
        response: { 200: rosterResponse },
      },
    },
    async (request) =>
      listCourseRoster(request.params.id, request.user!.id, request.query, deps(request)),
  );
};
