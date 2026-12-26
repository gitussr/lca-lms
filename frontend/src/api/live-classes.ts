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
  /** Held in the LMS itself, rather than on an outside service. */
  inApp: boolean;
}

/** As the course's admins and teachers see it. */
export interface LiveClass extends LiveClassBase {
  /** Null exactly when `inApp`. */
  meetingUrl: string | null;
}

export interface TeacherUpcomingClass extends LiveClass {
  course: { id: string; title: string };
}

/** As a student sees it: the server sends the link only around the class. */
export interface StudentLiveClass extends LiveClassBase {
  course: { id: string; title: string };
  joinOpensAt: string;
  canJoin: boolean;
  meetingUrl: string | null;
}

export interface LiveClassInput {
  title: string;
  startsAt: string;
  durationMinutes: number;
  /** Null: held in the LMS itself. */
  meetingUrl: string | null;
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
  /** Whether this server can hold a class itself. */
  callsAvailable: boolean;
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

/** What a browser needs to enter a class's video room. The token is a secret, good for minutes. */
export interface JoinedClass {
  url: string;
  token: string;
  title: string;
  endsAt: string;
}

export interface TeacherCallApi {
  join: () => Promise<JoinedClass>;
  end: () => Promise<void>;
  setSpeaker: (userId: string, allowed: boolean) => Promise<void>;
}
export interface StudentCallApi {
  join: () => Promise<JoinedClass>;
  setHand: (raised: boolean) => Promise<void>;
}

export const courseCallApi = (courseId: string, id: string): TeacherCallApi => ({
  join: () => api.post<JoinedClass>(`${base(courseId)}/${id}/join`),
  end: () => api.post<void>(`${base(courseId)}/${id}/end`),
  setSpeaker: (userId, allowed) =>
    api.put<void>(`${base(courseId)}/${id}/speakers/${userId}`, { allowed }),
});

export const myCallApi = (id: string): StudentCallApi => ({
  join: () => api.post<JoinedClass>(`/me/live-classes/${id}/join`),
  setHand: (raised) => api.put<void>(`/me/live-classes/${id}/hand`, { raised }),
});
