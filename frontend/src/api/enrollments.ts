/**
 * Enrollment (F-501 enroll, F-502 status, F-503 lists, F-504 the student's
 * own courses). Shapes mirror the backend's
 * `enrollment/enrollment.service.ts` `Enrollment`.
 */
import type { StudentLiveClass } from './live-classes.js';
import { api } from './client.js';
import type { CourseStatus } from './courses.js';
import type { UserStatus } from '../auth/types.js';

export type EnrollmentStatus = 'active' | 'suspended' | 'completed' | 'withdrawn';

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  enrolledAt: string;
  createdAt: string;
  updatedAt: string;
  student: { id: string; fullName: string; email: string; status: UserStatus };
  course: { id: string; title: string; slug: string; status: CourseStatus };
}

export interface EnrollInput {
  studentId: string;
  courseId: string;
}

export const ENROLLMENT_STATUSES: EnrollmentStatus[] = [
  'active',
  'suspended',
  'completed',
  'withdrawn',
];

export interface EnrollmentPage {
  items: Enrollment[];
  page: number;
  pageSize: number;
  total: number;
}

export interface EnrollmentQuery {
  courseId?: string;
  studentId?: string;
  status?: EnrollmentStatus;
  page: number;
  pageSize: number;
}

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return q.toString();
}

export const enrollmentListPath = (q: EnrollmentQuery): string =>
  `/admin/enrollments?${query({ ...q })}`;

/** A student on a teacher's roster: name and status only (F-503, least privilege). */
export interface RosterEntry {
  enrollmentId: string;
  fullName: string;
  status: EnrollmentStatus;
  enrolledAt: string;
}

export interface CourseRoster {
  course: { id: string; title: string };
  items: RosterEntry[];
  page: number;
  pageSize: number;
  total: number;
}

export interface RosterQuery {
  /** Omitted = everyone except withdrawn. */
  status?: EnrollmentStatus;
  page: number;
  pageSize: number;
}

export const rosterPath = (courseId: string, q: RosterQuery): string =>
  `/teacher/courses/${courseId}/students?${query({ ...q })}`;

export const enrollmentsApi = {
  enroll: async (input: EnrollInput) =>
    (await api.post<{ enrollment: Enrollment }>('/admin/enrollments', input)).enrollment,
  list: (q: EnrollmentQuery, signal?: AbortSignal) =>
    api.get<EnrollmentPage>(enrollmentListPath(q), { signal }),
  setStatus: async (id: string, status: EnrollmentStatus) =>
    (await api.patch<{ enrollment: Enrollment }>(`/admin/enrollments/${id}`, { status }))
      .enrollment,
  roster: (courseId: string, q: RosterQuery, signal?: AbortSignal) =>
    api.get<CourseRoster>(rosterPath(courseId, q), { signal }),
};

/** A course the signed-in student can open now (F-504: active enrollment, published course). */
export interface StudentCourse {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  enrolledAt: string;
  /** The primary teacher's name, if the course has one. */
  teacherName: string | null;
}

/** The student's home page (F-1101). */
export interface StudentDashboard {
  courses: StudentCourse[];
  /** Always null until progress tracking (F-1003). */
  continueLearning: null;
  /** The next few classes, soonest first; the full list is `myLiveClassesApi`. */
  upcomingLiveClasses: StudentLiveClass[];
}

export const myDashboardApi = {
  get: (signal?: AbortSignal) => api.get<StudentDashboard>('/me/dashboard', { signal }),
};
