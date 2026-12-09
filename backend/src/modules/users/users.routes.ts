import type { FastifyPluginAsync } from 'fastify';

import { requireRole } from '../auth/authorize.js';
import {
  setAccountStatus,
  SETTABLE_STATUSES,
  type SettableStatus,
} from './account-status.service.js';

/**
 * Shared user + role concerns; admin account status changes (F-101, F-110).
 *
 * Registered at the /api/v1 prefix by src/app.ts; owns `/admin/users/...`
 * (architecture decision D9).
 */

const publicUserSchema = {
  type: 'object',
  required: ['id', 'email', 'fullName', 'role', 'status', 'createdAt', 'updatedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    email: { type: 'string' },
    fullName: { type: 'string' },
    role: { type: 'string' },
    status: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

export const usersRoutes: FastifyPluginAsync = async (app) => {
  /**
   * F-110: activate or deactivate an account. Admin only; an admin can't
   * change their own status. Deactivation signs the user out everywhere.
   */
  app.patch<{ Params: { id: string }; Body: { status: SettableStatus } }>(
    '/admin/users/:id/status',
    {
      preHandler: requireRole('admin'),
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
        body: {
          type: 'object',
          required: ['status'],
          additionalProperties: false,
          properties: { status: { type: 'string', enum: [...SETTABLE_STATUSES] } },
        },
        response: {
          200: {
            type: 'object',
            required: ['user'],
            additionalProperties: false,
            properties: { user: publicUserSchema },
          },
        },
      },
    },
    async (request, reply) => {
      // requireRole guarantees a user; the non-null check keeps TypeScript honest.
      const actor = request.user!;
      const user = await setAccountStatus(
        { actor, targetId: request.params.id, status: request.body.status },
        { pool: app.services.pool, clock: app.services.clock, log: request.log },
      );
      void reply.header('cache-control', 'no-store');
      return { user };
    },
  );
};
