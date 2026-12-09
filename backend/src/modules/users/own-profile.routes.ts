import type { FastifyInstance, FastifyRequest } from 'fastify';

import { ValidationError } from '../../shared/errors.js';
import { requireRole } from '../auth/authorize.js';
import { ownProfileBodySchema, ownProfileResponse } from './accounts.schemas.js';
import {
  getOwnProfile,
  updateOwnProfile,
  type OwnProfileChanges,
  type ProfileRole,
} from './accounts.service.js';

/** The roles with a self-service profile. F-204 adds `teacher`. */
const SELF_PROFILE_ROLES = ['student'] as const satisfies readonly ProfileRole[];

/**
 * `GET/PATCH /me/profile` — the caller's own profile (F-203 students).
 *
 * The record is always the caller's: the id and role come from the session,
 * and the routes take no id at all, so there is nothing to point at someone
 * else (object-level check, invariant 5). Editable fields are the allow-list
 * in `ownProfileBodySchema` (name, phone). `no-store`: personal data. Admins
 * have no profile and get 403.
 */
export function registerOwnProfileRoutes(app: FastifyInstance): void {
  const preHandler = requireRole(...SELF_PROFILE_ROLES);
  const caller = (request: FastifyRequest) => ({
    id: request.user!.id,
    role: request.user!.role as ProfileRole,
  });

  app.get(
    '/me/profile',
    { preHandler, schema: { response: { 200: ownProfileResponse } } },
    async (request, reply) => {
      void reply.header('cache-control', 'no-store');
      const { id, role } = caller(request);
      return { profile: await getOwnProfile(role, id, { pool: app.services.pool }) };
    },
  );

  app.patch<{ Body: OwnProfileChanges }>(
    '/me/profile',
    { preHandler, schema: { body: ownProfileBodySchema, response: { 200: ownProfileResponse } } },
    async (request, reply) => {
      void reply.header('cache-control', 'no-store');
      // Non-editable fields (email, role, status…) were stripped by the schema;
      // a body that held only those has nothing left to change.
      if (Object.keys(request.body).length === 0) {
        throw new ValidationError(
          [{ location: 'body', path: '', message: 'only fullName and phone can be changed' }],
          'Nothing to update',
        );
      }
      const { id, role } = caller(request);
      return {
        profile: await updateOwnProfile(role, id, request.body, {
          pool: app.services.pool,
          log: request.log,
        }),
      };
    },
  );
}
