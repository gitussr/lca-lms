/**
 * What a student's home page shows (F-1101), scoped to the caller.
 *
 * `courses` is F-504's `listStudentCourses`: exactly the courses the student
 * may open now. The other two are placeholders the page hides while empty
 * (decision 2026-12-22): nothing records which lesson a student last opened
 * until progress tracking (F-1003), and live classes don't exist yet (F-803).
 */
import type { Pool } from 'pg';

import { listStudentCourses, type StudentCourse } from '../enrollment/access.service.js';

export interface StudentDashboard {
  courses: StudentCourse[];
  continueLearning: null;
  upcomingLiveClasses: never[];
}

export async function getStudentDashboard(
  studentId: string,
  pool: Pool,
): Promise<StudentDashboard> {
  return {
    courses: await listStudentCourses(pool, studentId),
    continueLearning: null,
    upcomingLiveClasses: [],
  };
}
