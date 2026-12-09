import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import {
  accountPageResponse,
  createAccountBodySchema,
  idParamsSchema,
  listQuerySchema,
  singleAccountResponse,
  updateAccountBodySchema,
} from '../users/accounts.schemas.js';
import {
  archiveAccount,
  createAccount,
  getAccount,
  listAccounts,
  updateAccount,
  type AccountInput,
  type ListQuery,
} from '../users/accounts.service.js';

/**
 * Admin student management (F-201); student self-profile (F-203).
 *
 * Registered at the /api/v1 prefix by src/app.ts (D9 route groups):
 *
 *   POST   /admin/students              create (pending, no password)
 *   GET    /admin/students              list: ?q=&status=&includeArchived=&page=&pageSize=
 *   GET    /admin/students/:id          view (archived included)
 *   PATCH  /admin/students/:id          edit name / email / phone
 *   POST   /admin/students/:id/archive  soft delete (no hard delete exists)
 *
 * Activation / deactivation is F-110's `PATCH /admin/users/:id/status`. The
 * logic is shared with teachers (F-202) in `users/accounts.service.ts`.
 */
export const studentsRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = requireRole('admin');
  const deps = (request: FastifyRequest) => ({
    pool: app.services.pool,
    clock: app.services.clock,
    log: request.log,
  });
  const actorId = (request: FastifyRequest): string => request.user!.id;

  // Rosters are personal data: never cached by the browser or a proxy.
  app.addHook('onSend', async (_request, reply) => {
    void reply.header('cache-control', 'no-store');
  });

  app.post<{ Body: AccountInput }>(
    '/admin/students',
    {
      preHandler: adminOnly,
      schema: {
        body: createAccountBodySchema,
        response: { 201: singleAccountResponse('student') },
      },
    },
    async (request, reply) => {
      const student = await createAccount('student', request.body, actorId(request), deps(request));
      return reply.code(201).send({ student });
    },
  );

  app.get<{ Querystring: ListQuery }>(
    '/admin/students',
    {
      preHandler: adminOnly,
      schema: { querystring: listQuerySchema, response: { 200: accountPageResponse() } },
    },
    async (request) => listAccounts('student', request.query, deps(request)),
  );

  app.get<{ Params: { id: string } }>(
    '/admin/students/:id',
    {
      preHandler: adminOnly,
      schema: { params: idParamsSchema, response: { 200: singleAccountResponse('student') } },
    },
    async (request) => ({
      student: await getAccount('student', request.params.id, deps(request)),
    }),
  );

  app.patch<{ Params: { id: string }; Body: Partial<AccountInput> }>(
    '/admin/students/:id',
    {
      preHandler: adminOnly,
      schema: {
        params: idParamsSchema,
        body: updateAccountBodySchema,
        response: { 200: singleAccountResponse('student') },
      },
    },
    async (request) => ({
      student: await updateAccount(
        'student',
        request.params.id,
        request.body,
        actorId(request),
        deps(request),
      ),
    }),
  );

  app.post<{ Params: { id: string } }>(
    '/admin/students/:id/archive',
    {
      preHandler: adminOnly,
      schema: { params: idParamsSchema, response: { 200: singleAccountResponse('student') } },
    },
    async (request) => ({
      student: await archiveAccount('student', request.params.id, actorId(request), deps(request)),
    }),
  );
};
