/**
 * JSON schemas for the live-class routes (Epic 8). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here.
 */
import { courseSummarySchema } from '../syllabus/syllabus.schemas.js';
import {
  LIVE_CLASS_STATUSES,
  MAX_DURATION_MINUTES,
  MAX_MEETING_URL_LENGTH,
  MIN_DURATION_MINUTES,
} from './live-classes.rules.js';

const UUID = { type: 'string', format: 'uuid' } as const;

const inputProperties = {
  title: {
    type: 'string',
    minLength: 1,
    maxLength: 200,
    // At least one visible character, and no U+0000 (Postgres can't store it).
    pattern: '^[^\\u0000]*[^\\s\\u0000][^\\u0000]*$',
  },
  // The format requires a UTC offset, so the time is never ambiguous.
  startsAt: { type: 'string', format: 'date-time', maxLength: 40 },
  durationMinutes: {
    type: 'integer',
    minimum: MIN_DURATION_MINUTES,
    maximum: MAX_DURATION_MINUTES,
  },
  /** Null: the class is held in the LMS itself. */
  meetingUrl: { type: ['string', 'null'], minLength: 1, maxLength: MAX_MEETING_URL_LENGTH },
  lessonId: { type: ['string', 'null'], format: 'uuid' },
} as const;

export const courseParamsSchema = {
  type: 'object',
  required: ['courseId'],
  properties: { courseId: UUID },
} as const;

export const liveClassParamsSchema = {
  type: 'object',
  required: ['courseId', 'liveClassId'],
  properties: { courseId: UUID, liveClassId: UUID },
} as const;

export const scheduleBodySchema = {
  type: 'object',
  required: ['title', 'startsAt', 'durationMinutes'],
  additionalProperties: false,
  properties: inputProperties,
} as const;

export const updateBodySchema = {
  type: 'object',
  minProperties: 1,
  additionalProperties: false,
  properties: inputProperties,
} as const;

const titled = {
  type: 'object',
  required: ['id', 'title'],
  properties: { id: { type: 'string' }, title: { type: 'string' } },
} as const;

const commonProperties = {
  id: { type: 'string' },
  title: { type: 'string' },
  startsAt: { type: 'string' },
  endsAt: { type: 'string' },
  status: { type: 'string', enum: LIVE_CLASS_STATUSES },
  hostName: { type: ['string', 'null'] },
  inApp: { type: 'boolean' },
  lesson: { ...titled, type: ['object', 'null'] },
} as const;
const COMMON_REQUIRED = [
  'id',
  'title',
  'startsAt',
  'endsAt',
  'status',
  'hostName',
  'inApp',
  'lesson',
] as const;

/** For the course's editors: has the link, unless the class is in the app. */
const liveClassSchema = {
  type: 'object',
  required: [...COMMON_REQUIRED, 'meetingUrl'],
  properties: { ...commonProperties, meetingUrl: { type: ['string', 'null'] } },
} as const;

export const teacherUpcomingClassSchema = {
  type: 'object',
  required: [...liveClassSchema.required, 'course'],
  properties: { ...liveClassSchema.properties, course: titled },
} as const;

/** For students: the link is null outside the join window. */
export const studentLiveClassSchema = {
  type: 'object',
  required: [...COMMON_REQUIRED, 'course', 'joinOpensAt', 'canJoin', 'meetingUrl'],
  properties: {
    ...commonProperties,
    course: titled,
    joinOpensAt: { type: 'string' },
    canJoin: { type: 'boolean' },
    meetingUrl: { type: ['string', 'null'] },
  },
} as const;

export const singleLiveClassResponse = {
  type: 'object',
  required: ['liveClass'],
  properties: { liveClass: liveClassSchema },
} as const;

export const courseLiveClassesResponse = {
  type: 'object',
  required: ['course', 'upcoming', 'past', 'lessons', 'callsAvailable'],
  properties: {
    course: courseSummarySchema,
    upcoming: { type: 'array', items: liveClassSchema },
    past: { type: 'array', items: liveClassSchema },
    lessons: { type: 'array', items: titled },
    callsAvailable: { type: 'boolean' },
  },
} as const;

export const studentLiveClassesResponse = {
  type: 'object',
  required: ['liveClasses'],
  properties: { liveClasses: { type: 'array', items: studentLiveClassSchema } },
} as const;

// --- In-app calls -----------------------------------------------------------

export const myLiveClassParamsSchema = {
  type: 'object',
  required: ['liveClassId'],
  properties: { liveClassId: UUID },
} as const;

export const speakerParamsSchema = {
  type: 'object',
  required: ['courseId', 'liveClassId', 'userId'],
  properties: { courseId: UUID, liveClassId: UUID, userId: UUID },
} as const;

export const speakerBodySchema = {
  type: 'object',
  required: ['allowed'],
  additionalProperties: false,
  properties: { allowed: { type: 'boolean' } },
} as const;

export const handBodySchema = {
  type: 'object',
  required: ['raised'],
  additionalProperties: false,
  properties: { raised: { type: 'boolean' } },
} as const;

export const joinedClassResponse = {
  type: 'object',
  required: ['url', 'token', 'title', 'endsAt'],
  properties: {
    url: { type: 'string' },
    token: { type: 'string' },
    title: { type: 'string' },
    endsAt: { type: 'string' },
  },
} as const;
