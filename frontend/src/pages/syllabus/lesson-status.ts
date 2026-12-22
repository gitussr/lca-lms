import type { LessonStatus } from '../../api/syllabus.js';

export const LESSON_STATUS_LABEL: Record<LessonStatus, string> = {
  draft: 'Draft',
  published: 'Published',
};
