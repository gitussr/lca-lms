import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { lessonsApi, type Lesson, type LessonDetail } from '../../api/syllabus.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { LessonEditorPage } from './LessonEditorPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const LESSON: Lesson = {
  id: 'l-1',
  title: 'Naming',
  position: 1,
  status: 'draft',
  body: 'First line\nSecond line',
  createdAt: '2026-12-22T09:00:00.000Z',
  updatedAt: '2026-12-22T09:00:00.000Z',
};

const DETAIL: LessonDetail = {
  course: { id: 'c-1', title: 'Python Basics', status: 'published' },
  subject: { id: 's-1', title: 'Basics' },
  chapter: { id: 'ch-1', title: 'Variables' },
  lesson: LESSON,
  video: null,
};

function setup(load: LessonDetail | Error = DETAIL) {
  const get = vi.spyOn(lessonsApi, 'get');
  if (load instanceof Error) get.mockRejectedValue(load);
  else get.mockResolvedValue(load);
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/teacher/chapters/:chapterId/lessons/:lessonId" element={<LessonEditorPage />} />
    </Routes>,
    { auth: authedAs({ role: 'teacher' }), route: '/teacher/chapters/ch-1/lessons/l-1' },
  );
  return { get, user };
}

describe('LessonEditorPage', () => {
  it('shows the lesson with nothing to save yet', async () => {
    const { get } = setup();
    expect(await screen.findByRole('heading', { name: 'Naming' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('ch-1', 'l-1', expect.anything());
    expect(screen.getByLabelText('Lesson text')).toHaveValue('First line\nSecond line');
    expect(screen.getByRole('switch', { name: 'Published' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('link', { name: '← Variables lessons' })).toHaveAttribute(
      'href',
      '/teacher/chapters/ch-1/lessons',
    );
  });

  it('saves only what changed, then has nothing left to save', async () => {
    const { user } = setup();
    const update = vi
      .spyOn(lessonsApi, 'update')
      .mockResolvedValue({ ...LESSON, body: 'New', status: 'published' });
    const text = await screen.findByLabelText('Lesson text');
    await user.clear(text);
    await user.type(text, 'New');
    await user.click(screen.getByRole('switch', { name: 'Published' }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(update).toHaveBeenCalledWith('ch-1', 'l-1', { body: 'New', status: 'published' });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('a taken title is shown under the field and keeps the typed text', async () => {
    const { user } = setup();
    vi.spyOn(lessonsApi, 'update').mockRejectedValue(
      new ApiError(409, 'LESSON_TITLE_TAKEN', 'taken'),
    );
    const title = await screen.findByLabelText('Title');
    await user.clear(title);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(title, 'Scope');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('This chapter already has a lesson with this title'),
    ).toBeInTheDocument();
    expect(title).toHaveValue('Scope');
  });

  it('another failure is reported without losing the text', async () => {
    const { user } = setup();
    vi.spyOn(lessonsApi, 'update').mockRejectedValue(new ApiError(500, 'INTERNAL_ERROR', 'Oops'));
    await user.type(await screen.findByLabelText('Lesson text'), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Could not save the lesson')).toBeInTheDocument();
    expect(screen.getByLabelText('Lesson text')).toHaveValue('First line\nSecond line!');
  });

  it('is read-only when the course is archived', async () => {
    setup({ ...DETAIL, course: { ...DETAIL.course, status: 'archived' } });
    expect(await screen.findByText(/archived: its content is kept/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Lesson text')).toHaveAttribute('readonly');
    expect(screen.getByRole('switch', { name: 'Published' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('shows a load failure', async () => {
    setup(new ApiError(404, 'NOT_FOUND', 'Lesson not found'));
    expect(await screen.findByText('Could not load this lesson')).toBeInTheDocument();
  });
});
