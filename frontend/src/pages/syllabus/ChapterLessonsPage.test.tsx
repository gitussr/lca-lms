import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { lessonsApi, type Lesson, type LessonList, type LessonStatus } from '../../api/syllabus.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { ChapterLessonsPage } from './ChapterLessonsPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const lesson = (
  id: string,
  title: string,
  position: number,
  status: LessonStatus = 'draft',
): Lesson => ({
  id,
  title,
  position,
  status,
  body: '',
  createdAt: '2026-12-22T09:00:00.000Z',
  updatedAt: '2026-12-22T09:00:00.000Z',
});

const LIST: LessonList = {
  course: { id: 'c-1', title: 'Python Basics', status: 'published' },
  subject: { id: 's-1', title: 'Basics' },
  chapter: { id: 'ch-1', title: 'Variables' },
  items: [lesson('l-1', 'Naming', 1, 'published'), lesson('l-2', 'Scope', 2)],
};

function setup(list: LessonList = LIST, role: 'admin' | 'teacher' = 'teacher') {
  const load = vi.spyOn(lessonsApi, 'list').mockResolvedValue(list);
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/:area/chapters/:chapterId/lessons" element={<ChapterLessonsPage />} />
    </Routes>,
    { auth: authedAs({ role }), route: `/${role}/chapters/ch-1/lessons` },
  );
  return { load, user };
}

describe('ChapterLessonsPage', () => {
  it('lists lessons in order with their status and links', async () => {
    const { load } = setup();
    expect(await screen.findByRole('heading', { name: 'Variables — lessons' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith('ch-1', expect.anything());
    const rows = within(screen.getByRole('list', { name: 'Lessons' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('1. Naming')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Published')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('2. Scope')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Draft')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Scope' })).toHaveAttribute(
      'href',
      '/teacher/chapters/ch-1/lessons/l-2',
    );
    expect(screen.getByRole('link', { name: '← Basics chapters' })).toHaveAttribute(
      'href',
      '/teacher/subjects/s-1/chapters',
    );
  });

  it('adds, renames, moves and deletes through the lessons API', async () => {
    const { load, user } = setup();
    const create = vi.spyOn(lessonsApi, 'create').mockResolvedValue(lesson('l-3', 'Types', 3));
    await user.type(await screen.findByLabelText('New lesson'), 'Types');
    await user.click(screen.getByRole('button', { name: 'Add lesson' }));
    expect(create).toHaveBeenCalledWith('ch-1', 'Types');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    const update = vi.spyOn(lessonsApi, 'update').mockResolvedValue(lesson('l-1', 'Names', 1));
    await user.click(screen.getByRole('button', { name: 'Rename Naming' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename lesson' });
    await user.clear(within(dialog).getByLabelText('Title'));
    await user.type(within(dialog).getByLabelText('Title'), 'Names');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(update).toHaveBeenCalledWith('ch-1', 'l-1', { title: 'Names' });

    const reorder = vi.spyOn(lessonsApi, 'reorder').mockResolvedValue(LIST);
    await user.click(await screen.findByRole('button', { name: 'Move Naming down' }));
    expect(reorder).toHaveBeenCalledWith('ch-1', ['l-2', 'l-1']);

    const remove = vi.spyOn(lessonsApi, 'remove').mockResolvedValue(undefined);
    await user.click(await screen.findByRole('button', { name: 'Delete Scope' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete lesson?' });
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledWith('ch-1', 'l-2');
  });

  it('shows a taken title under the field', async () => {
    const { user } = setup();
    vi.spyOn(lessonsApi, 'create').mockRejectedValue(
      new ApiError(409, 'LESSON_TITLE_TAKEN', 'taken'),
    );
    await user.type(await screen.findByLabelText('New lesson'), 'naming');
    await user.click(screen.getByRole('button', { name: 'Add lesson' }));
    expect(
      await screen.findByText('This chapter already has a lesson with this title'),
    ).toBeInTheDocument();
  });

  it('an archived course is read-only, but lessons can still be opened', async () => {
    setup({ ...LIST, course: { ...LIST.course, status: 'archived' } }, 'admin');
    expect(await screen.findByText(/archived: its content is kept/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('New lesson')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^(Move|Rename|Delete) / }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Naming' })).toHaveAttribute(
      'href',
      '/admin/chapters/ch-1/lessons/l-1',
    );
  });

  it('a chapter the teacher may not edit shows the refusal', async () => {
    setup();
    vi.mocked(lessonsApi.list).mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no'));
    renderWithAuth(
      <Routes>
        <Route path="/teacher/chapters/:chapterId/lessons" element={<ChapterLessonsPage />} />
      </Routes>,
      { auth: authedAs({ role: 'teacher' }), route: '/teacher/chapters/ch-9/lessons' },
    );
    expect(await screen.findByText(/could not load this chapter's lessons/i)).toBeInTheDocument();
  });
});
