/**
 * Admin student management (F-201) and account status (F-110) API calls.
 * Shapes mirror the backend's `users/accounts.service.ts` `ManagedAccount`.
 */
import { api } from './client.js';
import type { UserStatus } from '../auth/types.js';

export interface Student {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface StudentInput {
  fullName: string;
  email: string;
  phone: string | null;
}

export interface StudentPage {
  items: Student[];
  page: number;
  pageSize: number;
  total: number;
}

export interface StudentQuery {
  q?: string;
  status?: UserStatus;
  includeArchived?: boolean;
  page: number;
  pageSize: number;
}

export function studentListPath(query: StudentQuery): string {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.status) params.set('status', query.status);
  if (query.includeArchived) params.set('includeArchived', 'true');
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  return `/admin/students?${params.toString()}`;
}

export const studentsApi = {
  list: (query: StudentQuery, signal?: AbortSignal) =>
    api.get<StudentPage>(studentListPath(query), { signal }),
  create: async (input: StudentInput) =>
    (await api.post<{ student: Student }>('/admin/students', input)).student,
  update: async (id: string, changes: Partial<StudentInput>) =>
    (await api.patch<{ student: Student }>(`/admin/students/${id}`, changes)).student,
  archive: async (id: string) =>
    (await api.post<{ student: Student }>(`/admin/students/${id}/archive`)).student,
  setStatus: async (id: string, status: 'active' | 'inactive') =>
    (await api.patch<{ user: { status: UserStatus } }>(`/admin/users/${id}/status`, { status }))
      .user,
};
