/**
 * JSON schemas for the syllabus routes (F-601). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here.
 */
import { COURSE_STATUSES } from '../courses/courses.service.js';
import { MAX_SUBJECTS_PER_COURSE } from './subjects.service.js';

const UUID = { type: 'string', format: 'uuid' } as const;
const TITLE = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' } as const;

export const courseParamsSchema = {
  type: 'object',
  required: ['courseId'],
  properties: { courseId: UUID },
} as const;

export const subjectParamsSchema = {
  type: 'object',
  required: ['courseId', 'subjectId'],
  properties: { courseId: UUID, subjectId: UUID },
} as const;

export const subjectBodySchema = {
  type: 'object',
  required: ['title'],
  additionalProperties: false,
  properties: { title: TITLE },
} as const;

export const reorderSubjectsBodySchema = {
  type: 'object',
  required: ['subjectIds'],
  additionalProperties: false,
  properties: {
    subjectIds: { type: 'array', maxItems: MAX_SUBJECTS_PER_COURSE, items: UUID },
  },
} as const;

const subjectSchema = {
  type: 'object',
  required: ['id', 'title', 'position', 'createdAt', 'updatedAt'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    position: { type: 'integer' },
    createdAt: { type: 'string' },
    updatedAt: { type: 'string' },
  },
} as const;

export const singleSubjectResponse = {
  type: 'object',
  required: ['subject'],
  properties: { subject: subjectSchema },
} as const;

export const subjectListResponse = {
  type: 'object',
  required: ['course', 'items'],
  properties: {
    course: {
      type: 'object',
      required: ['id', 'title', 'status'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        status: { type: 'string', enum: COURSE_STATUSES },
      },
    },
    items: { type: 'array', items: subjectSchema },
  },
} as const;
