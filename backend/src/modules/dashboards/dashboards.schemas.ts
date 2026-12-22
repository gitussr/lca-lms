/**
 * JSON schemas for the dashboard routes (Epic 11). Response schemas double as
 * allow-lists: Fastify's serializer drops anything not listed here.
 */
import { studentCoursesResponse } from '../enrollment/enrollment.schemas.js';

export const studentDashboardResponse = {
  type: 'object',
  required: ['courses', 'continueLearning', 'upcomingLiveClasses'],
  additionalProperties: false,
  properties: {
    courses: studentCoursesResponse.properties.courses,
    // Always empty for now: F-1003 and F-803 define what goes in these.
    continueLearning: { type: 'null' },
    upcomingLiveClasses: { type: 'array', maxItems: 0 },
  },
} as const;
