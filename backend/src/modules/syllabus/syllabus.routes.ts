import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import {
  courseParamsSchema,
  reorderSubjectsBodySchema,
  singleSubjectResponse,
  subjectBodySchema,
  subjectListResponse,
  subjectParamsSchema,
} from './syllabus.schemas.js';
import {
  createSubject,
  deleteSubject,
  listSubjects,
  renameSubject,
  reorderSubjects,
  type SyllabusActor,
} from './subjects.service.js';

/**
 * Subjects (F-601); chapters (F-602), lessons (F-603) and the student
 * syllabus tree (F-604) follow.
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET    /courses/:courseId/subjects             list, in order
 *   POST   /courses/:courseId/subjects             add one (goes last)
 *   PUT    /courses/:courseId/subjects/order       reorder: { subjectIds }
 *   PATCH  /courses/:courseId/subjects/:subjectId  rename
 *   DELETE /courses/:courseId/subjects/:subjectId  soft delete
 *
 * Admins and teachers pass the role check; the service then lets a teacher
 * through only for a course they're assigned to (invariant 6).
 */
type CourseParams = { courseId: string };
type SubjectParams = CourseParams & { subjectId: string };

export const syllabusRoutes: FastifyPluginAsync = async (app) => {
  const editors = requireRole('admin', 'teacher');
  const deps = (request: FastifyRequest) => ({ pool: app.services.pool, log: request.log });
  const actor = (request: FastifyRequest): SyllabusActor => request.user!;

  app.get<{ Params: CourseParams }>(
    '/courses/:courseId/subjects',
    {
      preHandler: editors,
      schema: { params: courseParamsSchema, response: { 200: subjectListResponse } },
    },
    async (request) => listSubjects(actor(request), request.params.courseId, deps(request)),
  );

  app.post<{ Params: CourseParams; Body: { title: string } }>(
    '/courses/:courseId/subjects',
    {
      preHandler: editors,
      schema: {
        params: courseParamsSchema,
        body: subjectBodySchema,
        response: { 201: singleSubjectResponse },
      },
    },
    async (request, reply) => {
      const subject = await createSubject(
        actor(request),
        request.params.courseId,
        request.body,
        deps(request),
      );
      return reply.code(201).send({ subject });
    },
  );

  app.put<{ Params: CourseParams; Body: { subjectIds: string[] } }>(
    '/courses/:courseId/subjects/order',
    {
      preHandler: editors,
      schema: {
        params: courseParamsSchema,
        body: reorderSubjectsBodySchema,
        response: { 200: subjectListResponse },
      },
    },
    async (request) =>
      reorderSubjects(
        actor(request),
        request.params.courseId,
        request.body.subjectIds,
        deps(request),
      ),
  );

  app.patch<{ Params: SubjectParams; Body: { title: string } }>(
    '/courses/:courseId/subjects/:subjectId',
    {
      preHandler: editors,
      schema: {
        params: subjectParamsSchema,
        body: subjectBodySchema,
        response: { 200: singleSubjectResponse },
      },
    },
    async (request) => ({
      subject: await renameSubject(
        actor(request),
        request.params.courseId,
        request.params.subjectId,
        request.body,
        deps(request),
      ),
    }),
  );

  app.delete<{ Params: SubjectParams }>(
    '/courses/:courseId/subjects/:subjectId',
    { preHandler: editors, schema: { params: subjectParamsSchema } },
    async (request, reply) => {
      await deleteSubject(
        actor(request),
        request.params.courseId,
        request.params.subjectId,
        deps(request),
      );
      return reply.code(204).send();
    },
  );
};
