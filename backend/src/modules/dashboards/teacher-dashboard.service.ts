/**
 * What a teacher's home page shows (F-1103), scoped to the caller through
 * `course_teacher`.
 *
 * `courses` is F-302's `listAssignedCourses` (archived courses left out) plus
 * `activeStudents`: active enrollments of students who aren't archived, the
 * same rule as the admin dashboard's total (decision 2026-12-22). The class
 * list also has suspended and completed students, so it can be longer.
 *
 * The other two are placeholders the page hides while empty: live classes
 * (F-803) and progress tracking (Epic 10) don't exist yet.
 */
import type { Pool } from 'pg';

import { listAssignedCourses, type AssignedCourse } from '../courses/course-teachers.service.js';

export interface TeacherDashboardCourse extends AssignedCourse {
  activeStudents: number;
}

export interface TeacherDashboard {
  courses: TeacherDashboardCourse[];
  upcomingLiveClasses: never[];
  progressSnapshot: null;
}

export async function getTeacherDashboard(
  teacherId: string,
  pool: Pool,
): Promise<TeacherDashboard> {
  const courses = await listAssignedCourses(pool, teacherId);
  const { rows } = await pool.query<{ course_id: string; active: number }>(
    `SELECT e.course_id, count(*)::int AS active
       FROM enrollments e
       JOIN users u ON u.id = e.student_id AND u.deleted_at IS NULL
      WHERE e.course_id = ANY($1::uuid[]) AND e.status = 'active' AND e.deleted_at IS NULL
      GROUP BY e.course_id`,
    [courses.map((c) => c.id)],
  );
  const active = new Map(rows.map((r) => [r.course_id, r.active]));
  return {
    courses: courses.map((c) => ({ ...c, activeStudents: active.get(c.id) ?? 0 })),
    upcomingLiveClasses: [],
    progressSnapshot: null,
  };
}
