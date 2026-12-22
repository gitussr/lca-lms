import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { ValidationError } from '../../shared/errors.js';
import { requireRole } from '../auth/authorize.js';
import type { SyllabusActor } from '../syllabus/subjects.service.js';
import {
  chapterOnlyParamsSchema,
  createLessonBodySchema,
  lessonDetailResponse,
  lessonListResponse,
  lessonParamsSchema,
  reorderLessonsBodySchema,
  singleLessonResponse,
  studentLessonParamsSchema,
  studentLessonResponse,
  updateLessonBodySchema,
} from './lessons.schemas.js';
import {
  createLesson,
  deleteLesson,
  getLesson,
  listLessons,
  reorderLessons,
  updateLesson,
  type LessonChanges,
} from './lessons.service.js';
import { getStudentLesson } from './student-lesson.service.js';

/**
 * Lesson management (F-603) and the student's read (F-605).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   GET    /chapters/:chapterId/lessons            list, in order, without bodies
 *   POST   /chapters/:chapterId/lessons            add one: { title, body? } (a draft, goes last)
 *   PUT    /chapters/:chapterId/lessons/order      reorder: { lessonIds }
 *   GET    /chapters/:chapterId/lessons/:lessonId  one lesson with its body
 *   PATCH  /chapters/:chapterId/lessons/:lessonId  any of { title, body, status }
 *   DELETE /chapters/:chapterId/lessons/:lessonId  soft delete
 *
 *   GET    /me/lessons/:lessonId                   student: read a published lesson
 *
 * The `/chapters` routes are for editors only, drafts included. Admins and
 * teachers pass the role check; the service then lets a teacher through only for a course they're assigned to
 * (invariant 6), found through chapter and subject (invariant 4).
 * The student route goes through F-504's enrollment check (invariant 3).
 */
type ChapterParams = { chapterId: string };
type LessonParams = ChapterParams & { lessonId: string };

export const lessonsRoutes: FastifyPluginAsync = async (app) => {
  const editors = requireRole('admin', 'teacher');
  const deps = (request: FastifyRequest) => ({ pool: app.services.pool, log: request.log });
  const actor = (request: FastifyRequest): SyllabusActor => request.user!;

  app.get<{ Params: ChapterParams }>(
    '/chapters/:chapterId/lessons',
    {
      preHandler: editors,
      schema: { params: chapterOnlyParamsSchema, response: { 200: lessonListResponse } },
    },
    async (request) => listLessons(actor(request), request.params.chapterId, deps(request)),
  );

  app.post<{ Params: ChapterParams; Body: { title: string; body?: string } }>(
    '/chapters/:chapterId/lessons',
    {
      preHandler: editors,
      schema: {
        params: chapterOnlyParamsSchema,
        body: createLessonBodySchema,
        response: { 201: singleLessonResponse },
      },
    },
    async (request, reply) => {
      const lesson = await createLesson(
        actor(request),
        request.params.chapterId,
        request.body,
        deps(request),
      );
      return reply.code(201).send({ lesson });
    },
  );

  app.put<{ Params: ChapterParams; Body: { lessonIds: string[] } }>(
    '/chapters/:chapterId/lessons/order',
    {
      preHandler: editors,
      schema: {
        params: chapterOnlyParamsSchema,
        body: reorderLessonsBodySchema,
        response: { 200: lessonListResponse },
      },
    },
    async (request) =>
      reorderLessons(
        actor(request),
        request.params.chapterId,
        request.body.lessonIds,
        deps(request),
      ),
  );

  app.get<{ Params: LessonParams }>(
    '/chapters/:chapterId/lessons/:lessonId',
    {
      preHandler: editors,
      schema: { params: lessonParamsSchema, response: { 200: lessonDetailResponse } },
    },
    async (request) =>
      getLesson(actor(request), request.params.chapterId, request.params.lessonId, deps(request)),
  );

  app.patch<{ Params: LessonParams; Body: LessonChanges }>(
    '/chapters/:chapterId/lessons/:lessonId',
    {
      preHandler: editors,
      schema: {
        params: lessonParamsSchema,
        body: updateLessonBodySchema,
        response: { 200: singleLessonResponse },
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
      return {
        lesson: await updateLesson(
          actor(request),
          request.params.chapterId,
          request.params.lessonId,
          request.body,
          deps(request),
        ),
      };
    },
  );

  app.delete<{ Params: LessonParams }>(
    '/chapters/:chapterId/lessons/:lessonId',
    { preHandler: editors, schema: { params: lessonParamsSchema } },
    async (request, reply) => {
      await deleteLesson(
        actor(request),
        request.params.chapterId,
        request.params.lessonId,
        deps(request),
      );
      return reply.code(204).send();
    },
  );
  // --- Student view (F-605) -------------------------------------------------

  app.get<{ Params: { lessonId: string } }>(
    '/me/lessons/:lessonId',
    {
      preHandler: requireRole('student'),
      schema: { params: studentLessonParamsSchema, response: { 200: studentLessonResponse } },
    },
    async (request) => getStudentLesson(request.user!.id, request.params.lessonId, deps(request)),
  );
};
