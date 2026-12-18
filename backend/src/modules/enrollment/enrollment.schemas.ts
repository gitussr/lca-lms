/**
 * JSON schemas for the admin enrollment routes (F-501). Response schemas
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
