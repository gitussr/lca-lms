import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { config } from '../../shared/config.js';
import { ValidationError } from '../../shared/errors.js';
import { requireRole } from '../auth/authorize.js';
import type { SyllabusActor } from '../syllabus/subjects.service.js';
import { endClass, joinAsEditor, joinAsStudent, setHand, setSpeaker } from './calls.service.js';
import {
  courseLiveClassesResponse,
  courseParamsSchema,
  handBodySchema,
  joinedClassResponse,
  liveClassParamsSchema,
  myLiveClassParamsSchema,
  scheduleBodySchema,
  singleLiveClassResponse,
  speakerBodySchema,
  speakerParamsSchema,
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
 * Live classes (Epic 8), held in the LMS itself or, with a link, on an outside
 * service such as Google Meet or Zoom (D6).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET   /courses/:courseId/live-classes                       upcoming, past, and lessons to pick from
 *   POST  /courses/:courseId/live-classes                       schedule one (F-801)
 *   PATCH /courses/:courseId/live-classes/:liveClassId          change it (F-802)
 *   POST  /courses/:courseId/live-classes/:liveClassId/cancel   cancel it (F-802)
 *
 *   For classes held in the LMS (calls.service.ts):
 *   POST  /courses/:courseId/live-classes/:liveClassId/join               a pass for the video room
 *   POST  /courses/:courseId/live-classes/:liveClassId/end                end it for everyone
 *   PUT   /courses/:courseId/live-classes/:liveClassId/speakers/:userId   let a student speak: { allowed }
 *   POST  /me/live-classes/:liveClassId/join                              student: a pass
 *   PUT   /me/live-classes/:liveClassId/hand                              student: { raised }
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
    calls: app.services.calls,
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

  // --- In-app calls ---------------------------------------------------------

  app.post<{ Params: LiveClassParams }>(
    '/courses/:courseId/live-classes/:liveClassId/join',
    {
      preHandler: editors,
      schema: { params: liveClassParamsSchema, response: { 200: joinedClassResponse } },
    },
    async (request, reply) => {
      const { courseId, liveClassId } = request.params;
      void reply.header('cache-control', 'no-store');
      return joinAsEditor(request.user!, courseId, liveClassId, deps(request));
    },
  );

  app.post<{ Params: LiveClassParams }>(
    '/courses/:courseId/live-classes/:liveClassId/end',
    { preHandler: editors, schema: { params: liveClassParamsSchema } },
    async (request, reply) => {
      const { courseId, liveClassId } = request.params;
      await endClass(actor(request), courseId, liveClassId, deps(request));
      return reply.code(204).send();
    },
  );

  app.put<{ Params: LiveClassParams & { userId: string }; Body: { allowed: boolean } }>(
    '/courses/:courseId/live-classes/:liveClassId/speakers/:userId',
    { preHandler: editors, schema: { params: speakerParamsSchema, body: speakerBodySchema } },
    async (request, reply) => {
      const { courseId, liveClassId, userId } = request.params;
      const { allowed } = request.body;
      await setSpeaker(actor(request), courseId, liveClassId, userId, allowed, deps(request));
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { liveClassId: string } }>(
    '/me/live-classes/:liveClassId/join',
    {
      preHandler: requireRole('student'),
      schema: { params: myLiveClassParamsSchema, response: { 200: joinedClassResponse } },
    },
    async (request, reply) => {
      void reply.header('cache-control', 'no-store');
      return joinAsStudent(
        request.user!.id,
        request.params.liveClassId,
        config.liveClassJoinMinutes,
        deps(request),
      );
    },
  );

  app.put<{ Params: { liveClassId: string }; Body: { raised: boolean } }>(
    '/me/live-classes/:liveClassId/hand',
    {
      preHandler: requireRole('student'),
      schema: { params: myLiveClassParamsSchema, body: handBodySchema },
    },
    async (request, reply) => {
      await setHand(
        request.user!.id,
        request.params.liveClassId,
        request.body.raised,
        config.liveClassJoinMinutes,
        deps(request),
      );
      return reply.code(204).send();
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
