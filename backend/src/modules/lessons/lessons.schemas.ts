/**
 * JSON schemas for the lesson routes (F-603). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here — in
 * particular a list never carries lesson bodies.
 */
import { courseSummarySchema } from '../syllabus/syllabus.schemas.js';
import { lessonVideoSchema } from '../videos/videos.schemas.js';
import {
  LESSON_STATUSES,
  MAX_LESSON_BODY_LENGTH,
  MAX_LESSONS_PER_CHAPTER,
} from './lessons.service.js';

const UUID = { type: 'string', format: 'uuid' } as const;
// Postgres text can't hold U+0000: refuse it here (400) rather than fail there (500).
const TITLE = {
  type: 'string',
  minLength: 1,
  maxLength: 200,
  // At least one visible character.
  pattern: '^[^\\u0000]*[^\\s\\u0000][^\\u0000]*$',
} as const;
const BODY = {
  type: 'string',
  maxLength: MAX_LESSON_BODY_LENGTH,
  pattern: '^[^\\u0000]*$',
} as const;
const STATUS = { type: 'string', enum: LESSON_STATUSES } as const;

export const chapterOnlyParamsSchema = {
  type: 'object',
  required: ['chapterId'],
  properties: { chapterId: UUID },
} as const;

export const lessonParamsSchema = {
  type: 'object',
  required: ['chapterId', 'lessonId'],
  properties: { chapterId: UUID, lessonId: UUID },
} as const;

export const createLessonBodySchema = {
  type: 'object',
  required: ['title'],
  // `status` (and anything else) is stripped: a new lesson is always a draft.
  additionalProperties: false,
  properties: { title: TITLE, body: BODY },
} as const;

export const updateLessonBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: { title: TITLE, body: BODY, status: STATUS },
} as const;

export const reorderLessonsBodySchema = {
  type: 'object',
  required: ['lessonIds'],
  additionalProperties: false,
  properties: {
    lessonIds: { type: 'array', maxItems: MAX_LESSONS_PER_CHAPTER, items: UUID },
  },
} as const;

const summaryProperties = {
  id: { type: 'string' },
  title: { type: 'string' },
  status: STATUS,
  position: { type: 'integer' },
  createdAt: { type: 'string' },
  updatedAt: { type: 'string' },
} as const;
const SUMMARY_REQUIRED = ['id', 'title', 'status', 'position', 'createdAt', 'updatedAt'] as const;

const lessonSchema = {
  type: 'object',
  required: [...SUMMARY_REQUIRED, 'body'],
  properties: { ...summaryProperties, body: { type: 'string' } },
} as const;

const parentSchema = {
  type: 'object',
  required: ['id', 'title'],
  properties: { id: { type: 'string' }, title: { type: 'string' } },
} as const;

const scopeProperties = {
  course: courseSummarySchema,
  subject: parentSchema,
  chapter: parentSchema,
} as const;

export const singleLessonResponse = {
  type: 'object',
  required: ['lesson'],
  properties: { lesson: lessonSchema },
} as const;

export const lessonDetailResponse = {
  type: 'object',
  required: ['course', 'subject', 'chapter', 'lesson', 'video'],
  properties: {
    ...scopeProperties,
    lesson: lessonSchema,
    video: { ...lessonVideoSchema, type: ['object', 'null'] },
  },
} as const;

export const lessonListResponse = {
  type: 'object',
  required: ['course', 'subject', 'chapter', 'items'],
  properties: {
    ...scopeProperties,
    items: {
      type: 'array',
      items: { type: 'object', required: SUMMARY_REQUIRED, properties: summaryProperties },
    },
  },
} as const;

// --- Student view (F-605) ---------------------------------------------------

export const studentLessonParamsSchema = {
  type: 'object',
  required: ['lessonId'],
  properties: { lessonId: UUID },
} as const;

/** What a student reads: no status, position or timestamps. */
export const studentLessonResponse = {
  type: 'object',
  required: ['course', 'subject', 'chapter', 'lesson', 'video'],
  properties: {
    course: parentSchema,
    subject: parentSchema,
    chapter: parentSchema,
    lesson: {
      type: 'object',
      required: ['id', 'title', 'body'],
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    video: {
      type: ['object', 'null'],
      required: ['id', 'sizeBytes'],
      properties: { id: { type: 'string' }, sizeBytes: { type: 'integer' } },
    },
  },
} as const;
