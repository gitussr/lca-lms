/**
 * Admin course management (F-301) and teacher assignment (F-302). Shapes mirror the backend's
 * `courses/courses.service.ts` `Course`.
 */
import { api } from './client.js';
import type { UserStatus } from '../auth/types.js';

export type CourseStatus = 'draft' | 'published' | 'archived';

export interface CourseTeacher {
  id: string;
  fullName: string;
  email: string;
  status: UserStatus;
  isPrimary: boolean;
}

export interface Course {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  status: CourseStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /** Primary teacher first. */
  teachers: CourseTeacher[];
}

/** The whole new list; anyone left out is unassigned. */
export interface CourseTeachersInput {
  teacherIds: string[];
  /** One of `teacherIds`; omitted = the first. */
  primaryTeacherId?: string;
}

export interface CourseInput {
  title: string;
  slug: string;
  description: string | null;
}

export interface CoursePage {
  items: Course[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CourseQuery {
  q?: string;
  status?: CourseStatus;
  page: number;
  pageSize: number;
}

export function courseListPath(query: CourseQuery): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.status) params.set('status', query.status);
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  return `/admin/courses?${params.toString()}`;
}

/**
 * A slug suggestion from a title: lower-case ASCII letters and digits joined
 * by single hyphens, at most 80 characters (the server's rule). Accents are
 * dropped (`Café` → `cafe`); other scripts are removed, so the result can be
 * empty — the admin then types one.
 */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

export const coursesApi = {
  list: (query: CourseQuery, signal?: AbortSignal) =>
    api.get<CoursePage>(courseListPath(query), { signal }),
  get: async (id: string, signal?: AbortSignal) =>
    (await api.get<{ course: Course }>(`/admin/courses/${id}`, { signal })).course,
  create: async (input: CourseInput) =>
    (await api.post<{ course: Course }>('/admin/courses', input)).course,
  update: async (id: string, changes: Partial<CourseInput>) =>
    (await api.patch<{ course: Course }>(`/admin/courses/${id}`, changes)).course,
  publish: async (id: string) =>
    (await api.post<{ course: Course }>(`/admin/courses/${id}/publish`)).course,
  unpublish: async (id: string) =>
    (await api.post<{ course: Course }>(`/admin/courses/${id}/unpublish`)).course,
  archive: async (id: string) =>
    (await api.post<{ course: Course }>(`/admin/courses/${id}/archive`)).course,
  setTeachers: async (id: string, input: CourseTeachersInput) =>
    (await api.put<{ course: Course }>(`/admin/courses/${id}/teachers`, input)).course,
};
