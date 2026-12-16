/**
 * The caller's own profile: `GET/PATCH /api/v1/me/profile` (F-203 students,
 * F-204 teachers). Mirrors the backend's `OwnProfile`; only name and phone
 * are editable. Teachers also get `courses`, the courses they are assigned to.
 */
import { api } from './client.js';
import type { CourseStatus } from './courses.js';
import type { UserStatus } from '../auth/types.js';

export interface OwnProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

/** A course the signed-in teacher is assigned to (archived ones are left out). */
export interface AssignedCourse {
  id: string;
  title: string;
  slug: string;
  status: CourseStatus;
  isPrimary: boolean;
}

export interface OwnProfileView {
  profile: OwnProfile;
  /** Teachers only. */
  courses?: AssignedCourse[];
}

export interface OwnProfileChanges {
  fullName?: string;
  phone?: string | null;
}

export const profileApi = {
  get: (signal?: AbortSignal) => api.get<OwnProfileView>('/me/profile', { signal }),
  update: (changes: OwnProfileChanges) => api.patch<OwnProfileView>('/me/profile', changes),
};
