import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { ValidationError } from '../../shared/errors.js';
import { requireRole } from '../auth/authorize.js';
import { setCourseTeachers, type CourseTeachersInput } from './course-teachers.service.js';
import {
  courseIdParamsSchema,
  courseListQuerySchema,
  coursePageResponse,
  courseTeachersBodySchema,
  createCourseBodySchema,
  singleCourseResponse,
  updateCourseBodySchema,
} from './courses.schemas.js';
import {
  archiveCourse,
  createCourse,
  getCourse,
  listCourses,
  setPublishState,
  updateCourse,
  type CourseInput,
  type CourseListQuery,
} from './courses.service.js';

/**
 * Course CRUD (F-301), teacher assignment (F-302) and publish/unpublish
 * (F-303).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   POST   /admin/courses               create (always a draft)
 *   GET    /admin/courses               list: ?q=&status=&page=&pageSize=
 *   GET    /admin/courses/:id           view (archived included)
 *   PATCH  /admin/courses/:id           edit title / slug / description
 *   POST   /admin/courses/:id/publish   draft → published (idempotent)
 *   POST   /admin/courses/:id/unpublish published → draft (idempotent)
 *   POST   /admin/courses/:id/archive   archive (nothing is deleted)
 *   PUT    /admin/courses/:id/teachers  replace the assigned teachers
 *
 * All admin-only. Student- and teacher-facing course reads (published only)
 * arrive with Epics 5/6.
 */
export const coursesRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = requireRole('admin');
  const deps = (request: FastifyRequest) => ({
    pool: app.services.pool,
    clock: app.services.clock,
    log: request.log,
  });
  const actorId = (request: FastifyRequest): string => request.user!.id;

  app.post<{ Body: CourseInput }>(
    '/admin/courses',
    {
      preHandler: adminOnly,
      schema: { body: createCourseBodySchema, response: { 201: singleCourseResponse } },
    },
    async (request, reply) => {
      const course = await createCourse(request.body, actorId(request), deps(request));
      return reply.code(201).send({ course });
    },
  );

  app.get<{ Querystring: CourseListQuery }>(
    '/admin/courses',
    {
      preHandler: adminOnly,
      schema: { querystring: courseListQuerySchema, response: { 200: coursePageResponse } },
    },
    async (request) => listCourses(request.query, deps(request)),
  );

  app.get<{ Params: { id: string } }>(
    '/admin/courses/:id',
    {
      preHandler: adminOnly,
      schema: { params: courseIdParamsSchema, response: { 200: singleCourseResponse } },
    },
    async (request) => ({ course: await getCourse(request.params.id, deps(request)) }),
  );

  app.patch<{ Params: { id: string }; Body: Partial<CourseInput> }>(
    '/admin/courses/:id',
    {
      preHandler: adminOnly,
      schema: {
        params: courseIdParamsSchema,
        body: updateCourseBodySchema,
        response: { 200: singleCourseResponse },
      },
    },
    async (request) => {
      // Non-editable fields (status, …) were stripped by the schema; a body
      // that held only those has nothing left to change.
      if (Object.keys(request.body).length === 0) {
        throw new ValidationError(
          [
            {
              location: 'body',
              path: '',
              message: 'only title, slug and description can be changed',
            },
          ],
          'Nothing to update',
        );
      }
      return {
        course: await updateCourse(
          request.params.id,
          request.body,
          actorId(request),
          deps(request),
        ),
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/admin/courses/:id/archive',
    {
      preHandler: adminOnly,
      schema: { params: courseIdParamsSchema, response: { 200: singleCourseResponse } },
    },
    async (request) => ({
      course: await archiveCourse(request.params.id, actorId(request), deps(request)),
    }),
  );

  for (const [action, to] of [
    ['publish', 'published'],
    ['unpublish', 'draft'],
  ] as const) {
    app.post<{ Params: { id: string } }>(
      `/admin/courses/:id/${action}`,
      {
        preHandler: adminOnly,
        schema: { params: courseIdParamsSchema, response: { 200: singleCourseResponse } },
      },
      async (request) => ({
        course: await setPublishState(request.params.id, to, actorId(request), deps(request)),
      }),
    );
  }

  app.put<{ Params: { id: string }; Body: CourseTeachersInput }>(
    '/admin/courses/:id/teachers',
    {
      preHandler: adminOnly,
      schema: {
        params: courseIdParamsSchema,
        body: courseTeachersBodySchema,
        response: { 200: singleCourseResponse },
      },
    },
    async (request) => ({
      course: await setCourseTeachers(
        request.params.id,
        request.body,
        actorId(request),
        deps(request),
      ),
    }),
  );
};
