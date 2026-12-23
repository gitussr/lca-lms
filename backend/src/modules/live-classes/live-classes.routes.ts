import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { config } from '../../shared/config.js';
import { ValidationError } from '../../shared/errors.js';
import { requireRole } from '../auth/authorize.js';
import type { SyllabusActor } from '../syllabus/subjects.service.js';
import {
  courseLiveClassesResponse,
  courseParamsSchema,
  liveClassParamsSchema,
  scheduleBodySchema,
  singleLiveClassResponse,
  studentLiveClassesResponse,
  updateBodySchema,
} from './live-classes.schemas.js';
import {
  cancelLiveClass,
  listCourseLiveClasses,
  scheduleLiveClass,
  updateLiveClass,
  type LiveClassChanges,
  type LiveClassInput,
} from './live-classes.service.js';
import { listStudentLiveClasses } from './student-live-classes.service.js';

/**
 * Live classes (Epic 8). The meeting runs on an outside service such as
 * Google Meet or Zoom; the LMS keeps the schedule and the link (D6).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET   /courses/:courseId/live-classes                       upcoming, past, and lessons to pick from
 *   POST  /courses/:courseId/live-classes                       schedule one (F-801)
 *   PATCH /courses/:courseId/live-classes/:liveClassId          change it (F-802)
 *   POST  /courses/:courseId/live-classes/:liveClassId/cancel   cancel it (F-802)
 *
 *   GET   /me/live-classes                                      student: what's coming up (F-803)
 *
 * The `/courses` routes are for admins and the course's assigned teachers.
 */
type CourseParams = { courseId: string };
type LiveClassParams = CourseParams & { liveClassId: string };

export const liveClassesRoutes: FastifyPluginAsync = async (app) => {
  const editors = requireRole('admin', 'teacher');
  const deps = (request: FastifyRequest) => ({
    pool: app.services.pool,
    log: request.log,
    now: app.services.clock(),
  });
  const actor = (request: FastifyRequest): SyllabusActor => request.user!;

  app.get<{ Params: CourseParams }>(
    '/courses/:courseId/live-classes',
    {
      preHandler: editors,
      schema: { params: courseParamsSchema, response: { 200: courseLiveClassesResponse } },
    },
    async (request) =>
      listCourseLiveClasses(actor(request), request.params.courseId, deps(request)),
  );

  app.post<{ Params: CourseParams; Body: LiveClassInput }>(
    '/courses/:courseId/live-classes',
    {
      preHandler: editors,
      schema: {
        params: courseParamsSchema,
        body: scheduleBodySchema,
        response: { 201: singleLiveClassResponse },
      },
    },
    async (request, reply) => {
      const liveClass = await scheduleLiveClass(
        actor(request),
        request.params.courseId,
        request.body,
        deps(request),
      );
      return reply.code(201).send({ liveClass });
    },
  );

  app.patch<{ Params: LiveClassParams; Body: LiveClassChanges }>(
    '/courses/:courseId/live-classes/:liveClassId',
    {
      preHandler: editors,
      schema: {
        params: liveClassParamsSchema,
        body: updateBodySchema,
        response: { 200: singleLiveClassResponse },
      },
    },
    async (request) => {
      // A body of only unknown fields passes minProperties, then has them stripped.
      if (Object.keys(request.body).length === 0) {
        throw new ValidationError(
          [{ location: 'body', path: '', message: 'must have at least one editable field' }],
          'Nothing to update',
        );
      }
      const { courseId, liveClassId } = request.params;
      return {
        liveClass: await updateLiveClass(
          actor(request),
          courseId,
          liveClassId,
          request.body,
          deps(request),
        ),
      };
    },
  );

  app.post<{ Params: LiveClassParams }>(
    '/courses/:courseId/live-classes/:liveClassId/cancel',
    {
      preHandler: editors,
      schema: { params: liveClassParamsSchema, response: { 200: singleLiveClassResponse } },
    },
    async (request) => {
      const { courseId, liveClassId } = request.params;
      return {
        liveClass: await cancelLiveClass(actor(request), courseId, liveClassId, deps(request)),
      };
    },
  );

  // --- Student view (F-803) -------------------------------------------------

  app.get(
    '/me/live-classes',
    {
      preHandler: requireRole('student'),
      schema: { response: { 200: studentLiveClassesResponse } },
    },
    async (request) => ({
      liveClasses: await listStudentLiveClasses(app.services.pool, request.user!.id, {
        now: app.services.clock(),
        joinMinutes: config.liveClassJoinMinutes,
      }),
    }),
  );
};
