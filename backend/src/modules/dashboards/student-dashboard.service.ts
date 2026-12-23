/**
 * What a student's home page shows (F-1101), scoped to the caller.
 *
 * `courses` is F-504's `listStudentCourses`: exactly the courses the student
 * may open now. `upcomingLiveClasses` is the start of F-803's list, with the
 * same rule for the meeting link. `continueLearning` is a placeholder the page
 * hides (decision 2026-12-22): nothing records which lesson a student last
 * opened until progress tracking (F-1003).
 */
import type { Pool } from 'pg';

import { listStudentCourses, type StudentCourse } from '../enrollment/access.service.js';
import {
  listStudentLiveClasses,
  type StudentLiveClass,
} from '../live-classes/student-live-classes.service.js';

export const DASHBOARD_LIVE_CLASSES = 5;

export interface StudentDashboard {
  courses: StudentCourse[];
  continueLearning: null;
  upcomingLiveClasses: StudentLiveClass[];
}

export async function getStudentDashboard(
  studentId: string,
  pool: Pool,
  options: { now: Date; joinMinutes: number },
): Promise<StudentDashboard> {
  const courses = await listStudentCourses(pool, studentId);
  return {
    courses,
    continueLearning: null,
    upcomingLiveClasses: await listStudentLiveClasses(pool, studentId, {
      ...options,
      courses,
      limit: DASHBOARD_LIVE_CLASSES,
    }),
  };
}
