/**
 * JSON schemas shared by the admin student (F-201) and teacher (F-202)
 * routes. Response schemas double as allow-lists: Fastify's serializer drops
 * anything not listed here.
 */
import { USER_STATUSES } from './users.model.js';

/** Letters aren't allowed in a phone number; digits, spaces and + ( ) - . are. */
const PHONE = {
  type: ['string', 'null'],
  maxLength: 32,
  pattern: '^[0-9+()\\-. ]*$',
} as const;

const FULL_NAME = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;
const EMAIL = { type: 'string', format: 'email', maxLength: 254 } as const;

export const idParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const;

export const createAccountBodySchema = {
  type: 'object',
  required: ['fullName', 'email'],
  additionalProperties: false,
  properties: { fullName: FULL_NAME, email: EMAIL, phone: PHONE },
} as const;

export const updateAccountBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: { fullName: FULL_NAME, email: EMAIL, phone: PHONE },
} as const;

export const listQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: 100 },
    status: { type: 'string', enum: [...USER_STATUSES] },
    includeArchived: { type: 'boolean', default: false },
    page: { type: 'integer', minimum: 1, maximum: 10_000, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
} as const;

export const accountSchema = {
  type: 'object',
  required: ['id', 'email', 'fullName', 'phone', 'status', 'createdAt', 'updatedAt', 'archivedAt'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    email: { type: 'string' },
    fullName: { type: 'string' },
    phone: { type: ['string', 'null'] },
    status: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: ['string', 'null'] },
  },
} as const;

export function singleAccountResponse(key: string) {
  return {
    type: 'object',
    required: [key],
    additionalProperties: false,
    properties: { [key]: accountSchema },
  } as const;
}

export function accountPageResponse() {
  return {
    type: 'object',
    required: ['items', 'page', 'pageSize', 'total'],
    additionalProperties: false,
    properties: {
      items: { type: 'array', items: accountSchema },
      page: { type: 'integer' },
      pageSize: { type: 'integer' },
      total: { type: 'integer' },
    },
  } as const;
}

/**
 * F-203/F-204 self-service edit: the allow-list. Anything else (`email`,
 * `role`, `status`, …) is stripped by Fastify's `removeAdditional` before the
 * handler runs, so it can never reach the database.
 */
export const ownProfileBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: { fullName: FULL_NAME, phone: PHONE },
} as const;

const { archivedAt: _archivedAt, ...ownProfileProperties } = accountSchema.properties;

/** F-204: a teacher's assigned course, as their own profile shows it. */
const assignedCourseSchema = {
  type: 'object',
  required: ['id', 'title', 'slug', 'status', 'isPrimary'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    slug: { type: 'string' },
    status: { type: 'string' },
    isPrimary: { type: 'boolean' },
  },
} as const;

/** `courses` is present for teachers only (F-204); students get `profile` alone. */
export const ownProfileResponse = {
  type: 'object',
  required: ['profile'],
  additionalProperties: false,
  properties: {
    profile: {
      type: 'object',
      required: ['id', 'email', 'fullName', 'phone', 'status', 'createdAt', 'updatedAt'],
      additionalProperties: false,
      properties: ownProfileProperties,
    },
    courses: { type: 'array', items: assignedCourseSchema },
  },
} as const;
