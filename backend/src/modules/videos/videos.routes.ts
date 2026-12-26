import { Readable } from 'node:stream';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';

import { BadRequestError } from '../../shared/errors.js';
import { byUser, rateLimit, RATE_LIMITS } from '../../shared/rate-limit.js';
import { requireRole } from '../auth/authorize.js';
import { lessonParamsSchema, studentLessonParamsSchema } from '../lessons/lessons.schemas.js';
import { parseRange } from './video-file.js';
import { uploadVideoQuerySchema, uploadVideoResponse } from './videos.schemas.js';
import {
  openVideoAsEditor,
  openVideoAsStudent,
  removeVideo,
  uploadVideo,
  type LessonRef,
  type OpenVideo,
} from './videos.service.js';

/**
 * Recorded video (F-701, F-702, F-703).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   PUT    /chapters/:chapterId/lessons/:lessonId/video?filename=  upload or replace
 *   GET    /chapters/:chapterId/lessons/:lessonId/video            editors: play it
 *   DELETE /chapters/:chapterId/lessons/:lessonId/video            remove it
 *   GET    /me/lessons/:lessonId/video                             student: play it
 *
 * An upload is the file itself as `application/octet-stream`, streamed to
 * disk rather than held in memory. Playback supports byte ranges, which the
 * browser's player needs for seeking. A lesson's details say whether it has a
 * video.
 */

/** Sends the file, or the part of it that was asked for. */
async function sendVideo(
  request: FastifyRequest,
  reply: FastifyReply,
  { file, size, contentType }: OpenVideo,
): Promise<FastifyReply> {
  void reply
    .header('accept-ranges', 'bytes')
    // No copy may outlive the student's access.
    .header('cache-control', 'private, no-store');
  const range = parseRange(request.headers.range, size);
  if (range === 'unsatisfiable') {
    await file.close();
    return reply.code(416).header('content-range', `bytes */${size}`).send();
  }
  const { start, end } = range === 'full' ? { start: 0, end: size - 1 } : range;
  if (range !== 'full') {
    void reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`);
  }
  // The stream closes the file when it ends or the viewer goes away.
  return reply
    .type(contentType)
    .header('content-length', end - start + 1)
    .send(file.createReadStream({ start, end }));
}

export const videosRoutes: FastifyPluginAsync = async (app) => {
  const editors = requireRole('admin', 'teacher');
  const deps = (request: FastifyRequest) => ({
    pool: app.services.pool,
    store: app.services.videoStore,
    log: request.log,
  });

  // For this module's routes only: hand the body over unread. The store enforces the size.
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => {
    done(null, payload);
  });

  app.put<{ Params: LessonRef; Querystring: { filename: string }; Body: unknown }>(
    '/chapters/:chapterId/lessons/:lessonId/video',
    {
      preValidation: rateLimit(RATE_LIMITS.videoUpload, byUser),
      preHandler: editors,
      schema: {
        params: lessonParamsSchema,
        querystring: uploadVideoQuerySchema,
        response: { 200: uploadVideoResponse },
      },
    },
    async (request) => {
      const length = Number(request.headers['content-length']);
      const source = request.body;
      // A JSON or text body is parsed by the app's ordinary parsers, not left as a stream.
      if (!(source instanceof Readable) || !Number.isSafeInteger(length) || length <= 0) {
        throw new BadRequestError('Send the video file as the request body');
      }
      try {
        const upload = { filename: request.query.filename, length, source };
        return { video: await uploadVideo(request.user!, request.params, upload, deps(request)) };
      } catch (err) {
        // Let the rest of a refused file arrive, or the browser never reads our answer.
        source.resume();
        throw err;
      }
    },
  );

  app.delete<{ Params: LessonRef }>(
    '/chapters/:chapterId/lessons/:lessonId/video',
    { preHandler: editors, schema: { params: lessonParamsSchema } },
    async (request, reply) => {
      await removeVideo(request.user!, request.params, deps(request));
      return reply.code(204).send();
    },
  );

  // No automatic HEAD routes: Fastify would read the whole file to answer one.
  app.get<{ Params: LessonRef }>(
    '/chapters/:chapterId/lessons/:lessonId/video',
    { preHandler: editors, exposeHeadRoute: false, schema: { params: lessonParamsSchema } },
    async (request, reply) =>
      sendVideo(
        request,
        reply,
        await openVideoAsEditor(request.user!, request.params, deps(request)),
      ),
  );

  app.get<{ Params: { lessonId: string } }>(
    '/me/lessons/:lessonId/video',
    {
      preHandler: requireRole('student'),
      exposeHeadRoute: false,
      schema: { params: studentLessonParamsSchema },
    },
    async (request, reply) =>
      sendVideo(
        request,
        reply,
        await openVideoAsStudent(request.user!.id, request.params.lessonId, deps(request)),
      ),
  );
};
