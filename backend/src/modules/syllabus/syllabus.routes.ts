import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import {
  createChapter,
  deleteChapter,
  listChapters,
  renameChapter,
  reorderChapters,
} from './chapters.service.js';
import {
  chapterBodySchema,
  chapterListResponse,
  chapterParamsSchema,
  courseParamsSchema,
  reorderChaptersBodySchema,
  singleChapterResponse,
  reorderSubjectsBodySchema,
  singleSubjectResponse,
  studentSyllabusResponse,
  subjectBodySchema,
  subjectListResponse,
  subjectOnlyParamsSchema,
  subjectParamsSchema,
} from './syllabus.schemas.js';
import { getStudentSyllabus } from './student-syllabus.service.js';
import {
  createSubject,
  deleteSubject,
  listSubjects,
  renameSubject,
  reorderSubjects,
  type SyllabusActor,
} from './subjects.service.js';

/**
 * Subjects (F-601), chapters (F-602) and the student's view of the whole
 * syllabus (F-604). Lessons are managed in modules/lessons.
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET    /courses/:courseId/subjects             list, in order
 *   POST   /courses/:courseId/subjects             add one (goes last)
 *   PUT    /courses/:courseId/subjects/order       reorder: { subjectIds }
 *   PATCH  /courses/:courseId/subjects/:subjectId  rename
 *   DELETE /courses/:courseId/subjects/:subjectId  soft delete
 *
 *   GET    /subjects/:subjectId/chapters             list, in order
 *   POST   /subjects/:subjectId/chapters             add one (goes last)
 *   PUT    /subjects/:subjectId/chapters/order       reorder: { chapterIds }
 *   PATCH  /subjects/:subjectId/chapters/:chapterId  rename
 *   DELETE /subjects/:subjectId/chapters/:chapterId  soft delete
 *
 *   GET    /me/courses/:courseId/syllabus            student: the published tree
 *
 * On the editing routes admins and teachers pass the role check; the service then lets a teacher
 * through only for a course they're assigned to (invariant 6) — for
 * chapters, the course the subject belongs to (invariant 4).
 * The student route goes through F-504's enrollment check (invariant 3).
 */
type CourseParams = { courseId: string };
type SubjectParams = CourseParams & { subjectId: string };
type SubjectOnlyParams = { subjectId: string };
type ChapterParams = SubjectOnlyParams & { chapterId: string };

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

  // --- Chapters (F-602) -----------------------------------------------------

  app.get<{ Params: SubjectOnlyParams }>(
    '/subjects/:subjectId/chapters',
    {
      preHandler: editors,
      schema: { params: subjectOnlyParamsSchema, response: { 200: chapterListResponse } },
    },
    async (request) => listChapters(actor(request), request.params.subjectId, deps(request)),
  );

  app.post<{ Params: SubjectOnlyParams; Body: { title: string } }>(
    '/subjects/:subjectId/chapters',
    {
      preHandler: editors,
      schema: {
        params: subjectOnlyParamsSchema,
        body: chapterBodySchema,
        response: { 201: singleChapterResponse },
      },
    },
    async (request, reply) => {
      const chapter = await createChapter(
        actor(request),
        request.params.subjectId,
        request.body,
        deps(request),
      );
      return reply.code(201).send({ chapter });
    },
  );

  app.put<{ Params: SubjectOnlyParams; Body: { chapterIds: string[] } }>(
    '/subjects/:subjectId/chapters/order',
    {
      preHandler: editors,
      schema: {
        params: subjectOnlyParamsSchema,
        body: reorderChaptersBodySchema,
        response: { 200: chapterListResponse },
      },
    },
    async (request) =>
      reorderChapters(
        actor(request),
        request.params.subjectId,
        request.body.chapterIds,
        deps(request),
      ),
  );

  app.patch<{ Params: ChapterParams; Body: { title: string } }>(
    '/subjects/:subjectId/chapters/:chapterId',
    {
      preHandler: editors,
      schema: {
        params: chapterParamsSchema,
        body: chapterBodySchema,
        response: { 200: singleChapterResponse },
      },
    },
    async (request) => ({
      chapter: await renameChapter(
        actor(request),
        request.params.subjectId,
        request.params.chapterId,
        request.body,
        deps(request),
      ),
    }),
  );

  app.delete<{ Params: ChapterParams }>(
    '/subjects/:subjectId/chapters/:chapterId',
    { preHandler: editors, schema: { params: chapterParamsSchema } },
    async (request, reply) => {
      await deleteChapter(
        actor(request),
        request.params.subjectId,
        request.params.chapterId,
        deps(request),
      );
      return reply.code(204).send();
    },
  );

  // --- Student view (F-604) -------------------------------------------------

  app.get<{ Params: CourseParams }>(
    '/me/courses/:courseId/syllabus',
    {
      preHandler: requireRole('student'),
      schema: { params: courseParamsSchema, response: { 200: studentSyllabusResponse } },
    },
    async (request) => getStudentSyllabus(request.user!.id, request.params.courseId, deps(request)),
  );
};
