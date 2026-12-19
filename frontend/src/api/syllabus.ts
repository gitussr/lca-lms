import { api } from './client.js';
import type { CourseStatus } from './courses.js';

/**
 * Syllabus (F-601 subjects, F-602 chapters; lessons follow). Shapes mirror
 * `backend/src/modules/syllabus/syllabus.schemas.ts`. Admins and the
 * course's assigned teachers use the same endpoints; the server decides.
 */

/** A subject or a chapter: an ordered, titled item. */
export interface SyllabusItem {
  id: string;
  title: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export type Subject = SyllabusItem;
export type Chapter = SyllabusItem;

export interface SyllabusCourse {
  id: string;
  title: string;
  status: CourseStatus;
}

export interface SubjectList {
  course: SyllabusCourse;
  items: Subject[];
}

export interface ChapterList {
  course: SyllabusCourse;
  subject: { id: string; title: string };
  items: Chapter[];
}

const subjects = (courseId: string): string => `/courses/${courseId}/subjects`;

export const subjectsApi = {
  list: (courseId: string, signal?: AbortSignal) =>
    api.get<SubjectList>(subjects(courseId), { signal }),
  create: async (courseId: string, title: string) =>
    (await api.post<{ subject: Subject }>(subjects(courseId), { title })).subject,
  rename: async (courseId: string, subjectId: string, title: string) =>
    (await api.patch<{ subject: Subject }>(`${subjects(courseId)}/${subjectId}`, { title }))
      .subject,
  remove: (courseId: string, subjectId: string) =>
    api.delete<void>(`${subjects(courseId)}/${subjectId}`),
  reorder: (courseId: string, subjectIds: string[]) =>
    api.put<SubjectList>(`${subjects(courseId)}/order`, { subjectIds }),
};

const chapters = (subjectId: string): string => `/subjects/${subjectId}/chapters`;

export const chaptersApi = {
  list: (subjectId: string, signal?: AbortSignal) =>
    api.get<ChapterList>(chapters(subjectId), { signal }),
  create: async (subjectId: string, title: string) =>
    (await api.post<{ chapter: Chapter }>(chapters(subjectId), { title })).chapter,
  rename: async (subjectId: string, chapterId: string, title: string) =>
    (await api.patch<{ chapter: Chapter }>(`${chapters(subjectId)}/${chapterId}`, { title }))
      .chapter,
  remove: (subjectId: string, chapterId: string) =>
    api.delete<void>(`${chapters(subjectId)}/${chapterId}`),
  reorder: (subjectId: string, chapterIds: string[]) =>
    api.put<ChapterList>(`${chapters(subjectId)}/order`, { chapterIds }),
};
