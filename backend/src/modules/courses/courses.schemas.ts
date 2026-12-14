/**
 * JSON schemas for the admin course routes (F-301, F-302). Response schemas double
 * as allow-lists: Fastify's serializer drops anything not listed here.
 */
import { COURSE_STATUSES } from './courses.service.js';

const TITLE = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;
/** Lower-case letters, digits and single hyphens; mirrors the database CHECK. */
const SLUG = {
  type: 'string',
  minLength: 3,
  maxLength: 80,
  pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
} as const;
const DESCRIPTION = { type: ['string', 'null'], maxLength: 5000 } as const;

export const courseIdParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const;

export const createCourseBodySchema = {
  type: 'object',
  required: ['title', 'slug'],
  // `status` (and anything else) is stripped: a new course is always a draft.
  additionalProperties: false,
  properties: { title: TITLE, slug: SLUG, description: DESCRIPTION },
} as const;

export const updateCourseBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: { title: TITLE, slug: SLUG, description: DESCRIPTION },
} as const;

/** More than any real course needs; bounds the work one request can cause. */
const MAX_COURSE_TEACHERS = 20;

export const courseTeachersBodySchema = {
  type: 'object',
  required: ['teacherIds'],
  additionalProperties: false,
  properties: {
    teacherIds: {
      type: 'array',
      maxItems: MAX_COURSE_TEACHERS,
      items: { type: 'string', format: 'uuid' },
    },
    /** Must be one of `teacherIds`; omitted or null = the first of them. */
    primaryTeacherId: { type: ['string', 'null'], format: 'uuid' },
  },
} as const;

export const courseListQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: 100 },
    status: { type: 'string', enum: [...COURSE_STATUSES] },
    page: { type: 'integer', minimum: 1, maximum: 10_000, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
} as const;

export const courseSchema = {
  type: 'object',
  required: [
    'id',
    'title',
    'slug',
    'description',
    'status',
    'createdAt',
    'updatedAt',
    'archivedAt',
    'teachers',
  ],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    slug: { type: 'string' },
    description: { type: ['string', 'null'] },
    status: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    archivedAt: { type: ['string', 'null'] },
    teachers: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'fullName', 'email', 'status', 'isPrimary'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          fullName: { type: 'string' },
          email: { type: 'string' },
          status: { type: 'string' },
          isPrimary: { type: 'boolean' },
        },
      },
    },
  },
} as const;

export const singleCourseResponse = {
  type: 'object',
  required: ['course'],
  additionalProperties: false,
  properties: { course: courseSchema },
} as const;

export const coursePageResponse = {
  type: 'object',
  required: ['items', 'page', 'pageSize', 'total'],
  additionalProperties: false,
  properties: {
    items: { type: 'array', items: courseSchema },
    page: { type: 'integer' },
    pageSize: { type: 'integer' },
    total: { type: 'integer' },
  },
} as const;
