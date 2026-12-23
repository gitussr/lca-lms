/**
 * JSON schemas for the dashboard routes (Epic 11). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here.
 */
import { studentCoursesResponse } from '../enrollment/enrollment.schemas.js';
import {
  studentLiveClassSchema,
  teacherUpcomingClassSchema,
} from '../live-classes/live-classes.schemas.js';
import { ACTIVITY_TYPES, RECENT_ACTIVITY_LIMIT } from './admin-dashboard.service.js';

export const studentDashboardResponse = {
  type: 'object',
  required: ['courses', 'continueLearning', 'upcomingLiveClasses'],
  additionalProperties: false,
  properties: {
    courses: studentCoursesResponse.properties.courses,
    // Always null for now: F-1003 defines what goes in it.
    continueLearning: { type: 'null' },
    upcomingLiveClasses: { type: 'array', items: studentLiveClassSchema },
  },
} as const;

const count = { type: 'integer', minimum: 0 } as const;

/** Names only: no email or phone may be added here (F-1102). */
export const adminDashboardResponse = {
  type: 'object',
  required: ['counts', 'recentActivity'],
  additionalProperties: false,
  properties: {
    counts: {
      type: 'object',
      required: ['students', 'teachers', 'courses', 'activeEnrollments'],
      additionalProperties: false,
      properties: { students: count, teachers: count, courses: count, activeEnrollments: count },
    },
    recentActivity: {
      type: 'array',
      maxItems: RECENT_ACTIVITY_LIMIT,
      items: {
        type: 'object',
        required: ['type', 'action', 'id', 'name', 'course', 'at'],
        additionalProperties: false,
        properties: {
          type: { type: 'string', enum: ACTIVITY_TYPES },
          action: { type: 'string', enum: ['created', 'updated'] },
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string' },
          course: {
            type: ['object', 'null'],
            required: ['id', 'title'],
            additionalProperties: false,
            properties: { id: { type: 'string', format: 'uuid' }, title: { type: 'string' } },
          },
          at: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
} as const;

export const teacherDashboardResponse = {
  type: 'object',
  required: ['courses', 'upcomingLiveClasses', 'progressSnapshot'],
  additionalProperties: false,
  properties: {
    courses: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'slug', 'status', 'isPrimary', 'activeStudents'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          slug: { type: 'string' },
          status: { type: 'string', enum: ['draft', 'published'] },
          isPrimary: { type: 'boolean' },
          activeStudents: count,
        },
      },
    },
    upcomingLiveClasses: { type: 'array', items: teacherUpcomingClassSchema },
    // Always null for now: Epic 10 defines what goes in it.
    progressSnapshot: { type: 'null' },
  },
} as const;
