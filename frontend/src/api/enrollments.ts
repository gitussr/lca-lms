/**
 * Enrollment (F-501). Shapes mirror the backend's
 * `enrollment/enrollment.service.ts` `Enrollment`.
 */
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

export const enrollmentsApi = {
  enroll: async (input: EnrollInput) =>
    (await api.post<{ enrollment: Enrollment }>('/admin/enrollments', input)).enrollment,
};
