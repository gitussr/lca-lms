import { api } from './client.js';
import type { CourseStatus } from './courses.js';
import type { LessonVideo } from './videos.js';

/**
 * Syllabus (F-601 subjects, F-602 chapters, F-603 lessons). Shapes mirror
 * `syllabus/syllabus.schemas.ts` and `lessons/lessons.schemas.ts` in
 * `backend/src/modules`. Admins and the course's assigned teachers use the same endpoints; the server decides.
 */

/** A subject, chapter or lesson: an ordered, titled item. */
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

export type LessonStatus = 'draft' | 'published';

/** A lesson as lists carry it: without its body. */
export interface LessonSummary extends SyllabusItem {
  status: LessonStatus;
}

export interface Lesson extends LessonSummary {
  /** Plain text: render it as text, never as HTML. */
  body: string;
}

/** Mirrors the server's limit. */
export const MAX_LESSON_BODY_LENGTH = 50_000;

interface LessonScope {
  course: SyllabusCourse;
  subject: { id: string; title: string };
  chapter: { id: string; title: string };
}

export interface LessonList extends LessonScope {
  items: LessonSummary[];
}

export interface LessonDetail extends LessonScope {
  lesson: Lesson;
  video: LessonVideo | null;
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

const lessons = (chapterId: string): string => `/chapters/${chapterId}/lessons`;

export const lessonsApi = {
  list: (chapterId: string, signal?: AbortSignal) =>
    api.get<LessonList>(lessons(chapterId), { signal }),
  get: (chapterId: string, lessonId: string, signal?: AbortSignal) =>
    api.get<LessonDetail>(`${lessons(chapterId)}/${lessonId}`, { signal }),
  /** A new lesson is a draft with an empty body. */
  create: async (chapterId: string, title: string) =>
    (await api.post<{ lesson: Lesson }>(lessons(chapterId), { title })).lesson,
  update: async (
    chapterId: string,
    lessonId: string,
    changes: Partial<Pick<Lesson, 'title' | 'body' | 'status'>>,
  ) => (await api.patch<{ lesson: Lesson }>(`${lessons(chapterId)}/${lessonId}`, changes)).lesson,
  remove: (chapterId: string, lessonId: string) =>
    api.delete<void>(`${lessons(chapterId)}/${lessonId}`),
  reorder: (chapterId: string, lessonIds: string[]) =>
    api.put<LessonList>(`${lessons(chapterId)}/order`, { lessonIds }),
};

/** A course's syllabus as its students see it (F-604): published lessons, titles only. */
export interface StudentSyllabus {
  course: { id: string; title: string };
  subjects: {
    id: string;
    title: string;
    chapters: { id: string; title: string; lessons: { id: string; title: string }[] }[];
  }[];
}

export const mySyllabusApi = {
  get: (courseId: string, signal?: AbortSignal) =>
    api.get<StudentSyllabus>(`/me/courses/${courseId}/syllabus`, { signal }),
};

/** A published lesson as a student reads it (F-605). */
export interface StudentLesson {
  course: { id: string; title: string };
  subject: { id: string; title: string };
  chapter: { id: string; title: string };
  /** `body` is plain text: render it as text, never as HTML. */
  lesson: { id: string; title: string; body: string };
  video: { id: string; sizeBytes: number } | null;
}

export const myLessonsApi = {
  get: (lessonId: string, signal?: AbortSignal) =>
    api.get<StudentLesson>(`/me/lessons/${lessonId}`, { signal }),
};
