import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../api/client.js';
import { myLessonsApi, type StudentLesson } from '../api/syllabus.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';
import { StudentLessonPage } from './StudentLessonPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const LESSON: StudentLesson = {
  course: { id: 'c-1', title: 'Python Basics' },
  subject: { id: 's-1', title: 'Basics' },
  chapter: { id: 'ch-1', title: 'Variables' },
  lesson: { id: 'l-1', title: 'Naming', body: 'First\n  <b>second</b>' },
  video: null,
};

const render = () =>
  renderWithAuth(
    <Routes>
      <Route path="/lessons/:lessonId" element={<StudentLessonPage />} />
    </Routes>,
    { auth: authedAs({ role: 'student' }), route: '/lessons/l-1' },
  );

describe('StudentLessonPage', () => {
  it('shows the text as text, with a way back to the course', async () => {
    const get = vi.spyOn(myLessonsApi, 'get').mockResolvedValue(LESSON);
    render();
    expect(await screen.findByRole('heading', { name: 'Naming' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('l-1', expect.anything());
    expect(screen.getByRole('article').textContent).toBe('First\n  <b>second</b>');
    expect(screen.getByRole('article').querySelector('b')).toBeNull();
    expect(screen.getByRole('link', { name: '← Python Basics' })).toHaveAttribute(
      'href',
      '/courses/c-1',
    );
  });

  it('says so when the lesson has no text', async () => {
    vi.spyOn(myLessonsApi, 'get').mockResolvedValue({
      ...LESSON,
      lesson: { ...LESSON.lesson, body: '' },
    });
    render();
    expect(await screen.findByText('This lesson has no text yet.')).toBeInTheDocument();
  });

  it('plays the video, above the text if there is any', async () => {
    const video = { id: 'v-1', sizeBytes: 42 * 1024 * 1024 };
    const get = vi.spyOn(myLessonsApi, 'get').mockResolvedValue({ ...LESSON, video });
    const { unmount } = render();
    expect(await screen.findByLabelText('Video: Naming')).toHaveAttribute(
      'src',
      '/api/v1/me/lessons/l-1/video?v=v-1',
    );
    expect(screen.getByText(/about 42 MB of data/)).toBeInTheDocument();
    expect(screen.getByRole('article')).toBeInTheDocument();
    unmount();

    get.mockResolvedValue({ ...LESSON, lesson: { ...LESSON.lesson, body: '' }, video });
    render();
    expect(await screen.findByLabelText('Video: Naming')).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('a lesson the student may not open is unavailable, with no retry', async () => {
    vi.spyOn(myLessonsApi, 'get').mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'Lesson not found'),
    );
    render();
    expect(await screen.findByText('This lesson isn’t available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← My courses' })).toHaveAttribute('href', '/');
  });

  it('another failure can be retried', async () => {
    vi.spyOn(myLessonsApi, 'get')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'Oops'))
      .mockResolvedValueOnce(LESSON);
    render();
    await userEvent.setup().click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: 'Naming' })).toBeInTheDocument();
  });
});
