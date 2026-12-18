import { ENROLLMENT_STATUSES } from './enrollment.service.js';

/**
 * JSON schemas for the admin enrollment routes (F-501, F-502). Response schemas
 * double as allow-lists: Fastify's serializer drops anything not listed here.
 */

export const enrollBodySchema = {
  type: 'object',
  required: ['studentId', 'courseId'],
  // `status`, `enrolledBy` (and anything else) are stripped: a new enrollment
  // is always active, and the actor is the signed-in admin.
  additionalProperties: false,
  properties: {
    studentId: { type: 'string', format: 'uuid' },
    courseId: { type: 'string', format: 'uuid' },
  },
} as const;

export const enrollmentIdParamsSchema = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const;

export const enrollmentStatusBodySchema = {
  type: 'object',
  required: ['status'],
  additionalProperties: false,
  properties: { status: { type: 'string', enum: [...ENROLLMENT_STATUSES] } },
} as const;

const summary = (props: readonly string[]) =>
  ({
    type: 'object',
    required: props,
    additionalProperties: false,
    properties: Object.fromEntries(props.map((p) => [p, { type: 'string' }])),
  }) as const;

export const enrollmentSchema = {
  type: 'object',
  required: ['id', 'status', 'enrolledAt', 'createdAt', 'updatedAt', 'student', 'course'],
  additionalProperties: false,
  properties: {
    id: { type: 'string' },
    status: { type: 'string' },
    enrolledAt: { type: 'string' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
    student: summary(['id', 'fullName', 'email', 'status']),
    course: summary(['id', 'title', 'slug', 'status']),
  },
} as const;

export const singleEnrollmentResponse = {
  type: 'object',
  required: ['enrollment'],
  additionalProperties: false,
  properties: { enrollment: enrollmentSchema },
} as const;

export const studentCoursesResponse = {
  type: 'object',
  required: ['courses'],
  additionalProperties: false,
  properties: {
    courses: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'slug', 'description', 'enrolledAt', 'teacherName'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          slug: { type: 'string' },
          description: { type: ['string', 'null'] },
          enrolledAt: { type: 'string' },
          teacherName: { type: ['string', 'null'] },
        },
      },
    },
  },
} as const;
