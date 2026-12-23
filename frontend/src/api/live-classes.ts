/** Live classes (Epic 8). Mirrors the backend's `live-classes` module. */
import { api } from './client.js';
import type { SyllabusCourse } from './syllabus.js';

export type LiveClassStatus = 'scheduled' | 'cancelled';

interface LiveClassBase {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: LiveClassStatus;
  hostName: string | null;
  lesson: { id: string; title: string } | null;
}

/** As the course's admins and teachers see it: always with the link. */
export interface LiveClass extends LiveClassBase {
  meetingUrl: string;
}

export interface TeacherUpcomingClass extends LiveClass {
  course: { id: string; title: string };
}

/** As a student sees it: the server sends the link only around the class. */
export interface StudentLiveClass extends LiveClassBase {
  course: { id: string; title: string };
  joinOpensAt: string;
  meetingUrl: string | null;
}

export interface LiveClassInput {
  title: string;
  startsAt: string;
  durationMinutes: number;
  meetingUrl: string;
  lessonId: string | null;
}

export interface CourseLiveClasses {
  course: SyllabusCourse;
  /** Soonest first. */
  upcoming: LiveClass[];
  /** Latest first; only the most recent ones. */
  past: LiveClass[];
  /** Every lesson of the course, to choose from. */
  lessons: { id: string; title: string }[];
}

const base = (courseId: string): string => `/courses/${courseId}/live-classes`;

export const liveClassesApi = {
  list: (courseId: string, signal?: AbortSignal) =>
    api.get<CourseLiveClasses>(base(courseId), { signal }),
  schedule: async (courseId: string, input: LiveClassInput) =>
    (await api.post<{ liveClass: LiveClass }>(base(courseId), input)).liveClass,
  update: async (courseId: string, id: string, changes: LiveClassInput) =>
    (await api.patch<{ liveClass: LiveClass }>(`${base(courseId)}/${id}`, changes)).liveClass,
  cancel: async (courseId: string, id: string) =>
    (await api.post<{ liveClass: LiveClass }>(`${base(courseId)}/${id}/cancel`)).liveClass,
};

export const myLiveClassesApi = {
  list: async (signal?: AbortSignal) =>
    (await api.get<{ liveClasses: StudentLiveClass[] }>('/me/live-classes', { signal }))
      .liveClasses,
};
