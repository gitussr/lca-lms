import { api } from './client.js';
import type { CourseStatus } from './courses.js';

/**
 * Syllabus (F-601 subjects; chapters and lessons follow). Shapes mirror
 * `backend/src/modules/syllabus/syllabus.schemas.ts`. Admins and the
 * course's assigned teachers use the same endpoints; the server decides.
 */

export interface Subject {
  id: string;
  title: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface SubjectList {
  course: { id: string; title: string; status: CourseStatus };
  items: Subject[];
}

const base = (courseId: string): string => `/courses/${courseId}/subjects`;

export const subjectsApi = {
  list: (courseId: string, signal?: AbortSignal) =>
    api.get<SubjectList>(base(courseId), { signal }),
  create: async (courseId: string, title: string) =>
    (await api.post<{ subject: Subject }>(base(courseId), { title })).subject,
  rename: async (courseId: string, subjectId: string, title: string) =>
    (await api.patch<{ subject: Subject }>(`${base(courseId)}/${subjectId}`, { title })).subject,
  remove: (courseId: string, subjectId: string) =>
    api.delete<void>(`${base(courseId)}/${subjectId}`),
  reorder: (courseId: string, subjectIds: string[]) =>
    api.put<SubjectList>(`${base(courseId)}/order`, { subjectIds }),
};
