/**
 * JSON schemas for the syllabus routes (F-601 subjects, F-602 chapters). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here.
 */
import { COURSE_STATUSES } from '../courses/courses.service.js';
import { MAX_CHAPTERS_PER_SUBJECT } from './chapters.service.js';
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

/** A subject or a chapter: both are an ordered, titled item. */
const itemSchema = {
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
  properties: { subject: itemSchema },
} as const;

export const courseSummarySchema = {
  type: 'object',
  required: ['id', 'title', 'status'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'string', enum: COURSE_STATUSES },
  },
} as const;

export const subjectListResponse = {
  type: 'object',
  required: ['course', 'items'],
  properties: {
    course: courseSummarySchema,
    items: { type: 'array', items: itemSchema },
  },
} as const;

// --- Chapters (F-602) -------------------------------------------------------

export const subjectOnlyParamsSchema = {
  type: 'object',
  required: ['subjectId'],
  properties: { subjectId: UUID },
} as const;

export const chapterParamsSchema = {
  type: 'object',
  required: ['subjectId', 'chapterId'],
  properties: { subjectId: UUID, chapterId: UUID },
} as const;

/** Same body as a subject's: just the title. */
export const chapterBodySchema = subjectBodySchema;

export const reorderChaptersBodySchema = {
  type: 'object',
  required: ['chapterIds'],
  additionalProperties: false,
  properties: {
    chapterIds: { type: 'array', maxItems: MAX_CHAPTERS_PER_SUBJECT, items: UUID },
  },
} as const;

export const singleChapterResponse = {
  type: 'object',
  required: ['chapter'],
  properties: { chapter: itemSchema },
} as const;

export const chapterListResponse = {
  type: 'object',
  required: ['course', 'subject', 'items'],
  properties: {
    course: courseSummarySchema,
    subject: {
      type: 'object',
      required: ['id', 'title'],
      properties: { id: { type: 'string' }, title: { type: 'string' } },
    },
    items: { type: 'array', items: itemSchema },
  },
} as const;

// --- Student view (F-604) ---------------------------------------------------

const TITLED = { id: { type: 'string' }, title: { type: 'string' } } as const;

/** Titles and ids only: no status, position, timestamps or lesson bodies. */
export const studentSyllabusResponse = {
  type: 'object',
  required: ['course', 'subjects'],
  properties: {
    course: { type: 'object', required: ['id', 'title'], properties: TITLED },
    subjects: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'chapters'],
        properties: {
          ...TITLED,
          chapters: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'title', 'lessons'],
              properties: {
                ...TITLED,
                lessons: {
                  type: 'array',
                  items: { type: 'object', required: ['id', 'title'], properties: TITLED },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;
