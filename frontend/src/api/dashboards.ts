/** Admin dashboard (F-1102). Mirrors the backend's `dashboards/admin-dashboard.service.ts`. */
import { api } from './client.js';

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
