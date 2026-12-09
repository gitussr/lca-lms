import type { FastifyInstance, FastifyRequest } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import {
  accountPageResponse,
  createAccountBodySchema,
  idParamsSchema,
  listQuerySchema,
  singleAccountResponse,
  updateAccountBodySchema,
} from './accounts.schemas.js';
import {
  archiveAccount,
  createAccount,
  getAccount,
  listAccounts,
  updateAccount,
  type AccountInput,
  type ListQuery,
  type ProfileRole,
} from './accounts.service.js';

/**
 * The admin CRUD routes for one kind of profile account — students (F-201)
 * and teachers (F-202) register the same five routes through this:
 *
 *   POST   /admin/<plural>              create (pending, no password)
 *   GET    /admin/<plural>              list: ?q=&status=&includeArchived=&page=&pageSize=
 *   GET    /admin/<plural>/:id          view (archived included)
 *   PATCH  /admin/<plural>/:id          edit name / email / phone
 *   POST   /admin/<plural>/:id/archive  soft delete (no hard delete exists)
 *
 * Every route is `requireRole('admin')` and `no-store`. The response wraps the
 * account in a key named after the role (`{ student }`, `{ teacher }`).
 * Activation / deactivation is F-110's `PATCH /admin/users/:id/status`.
 *
 * Call it from inside a module's route plugin: the `no-store` hook is scoped
 * to that plugin's encapsulation context.
 */
export function registerAccountRoutes(app: FastifyInstance, role: ProfileRole): void {
  const base = `/admin/${role}s`;
  const adminOnly = requireRole('admin');
  const deps = (request: FastifyRequest) => ({
    pool: app.services.pool,
    clock: app.services.clock,
    log: request.log,
  });
  const actorId = (request: FastifyRequest): string => request.user!.id;
  const one = singleAccountResponse(role);

  // Rosters are personal data: never cached by the browser or a proxy.
  app.addHook('onSend', async (_request, reply) => {
    void reply.header('cache-control', 'no-store');
  });

  app.post<{ Body: AccountInput }>(
    base,
    { preHandler: adminOnly, schema: { body: createAccountBodySchema, response: { 201: one } } },
    async (request, reply) => {
      const account = await createAccount(role, request.body, actorId(request), deps(request));
      return reply.code(201).send({ [role]: account });
    },
  );

  app.get<{ Querystring: ListQuery }>(
    base,
    {
      preHandler: adminOnly,
      schema: { querystring: listQuerySchema, response: { 200: accountPageResponse() } },
    },
    async (request) => listAccounts(role, request.query, deps(request)),
  );

  app.get<{ Params: { id: string } }>(
    `${base}/:id`,
    { preHandler: adminOnly, schema: { params: idParamsSchema, response: { 200: one } } },
    async (request) => ({ [role]: await getAccount(role, request.params.id, deps(request)) }),
  );

  app.patch<{ Params: { id: string }; Body: Partial<AccountInput> }>(
    `${base}/:id`,
    {
      preHandler: adminOnly,
      schema: { params: idParamsSchema, body: updateAccountBodySchema, response: { 200: one } },
    },
    async (request) => ({
      [role]: await updateAccount(
        role,
        request.params.id,
        request.body,
        actorId(request),
        deps(request),
      ),
    }),
  );

  app.post<{ Params: { id: string } }>(
    `${base}/:id/archive`,
    { preHandler: adminOnly, schema: { params: idParamsSchema, response: { 200: one } } },
    async (request) => ({
      [role]: await archiveAccount(role, request.params.id, actorId(request), deps(request)),
    }),
  );
}
