/** Admin (F-1102) and teacher (F-1103) dashboards. Mirrors the backend's `dashboards` module. */
import { api } from './client.js';
import type { TeacherUpcomingClass } from './live-classes.js';
import type { AssignedCourse } from './profile.js';

export interface RecentActivity {
  type: 'student' | 'teacher' | 'course' | 'enrollment';
  action: 'created' | 'updated';
  id: string;
  /** A person's name or a course title; for an enrollment, the student's name. */
  name: string;
  /** Enrollments only. */
  course: { id: string; title: string } | null;
  at: string;
}

export interface AdminDashboard {
  counts: { students: number; teachers: number; courses: number; activeEnrollments: number };
  /** Newest first. */
  recentActivity: RecentActivity[];
}

export const adminDashboardApi = {
  get: (signal?: AbortSignal) => api.get<AdminDashboard>('/admin/dashboard', { signal }),
};

export interface TeacherDashboardCourse extends AssignedCourse {
  /** Active enrollments only; the class list can be longer. */
  activeStudents: number;
}

export interface TeacherDashboard {
  courses: TeacherDashboardCourse[];
  /** The next few scheduled classes, soonest first. */
  upcomingLiveClasses: TeacherUpcomingClass[];
  /** Always null until progress tracking (Epic 10). */
  progressSnapshot: null;
}

export const teacherDashboardApi = {
  get: (signal?: AbortSignal) => api.get<TeacherDashboard>('/teacher/dashboard', { signal }),
};
