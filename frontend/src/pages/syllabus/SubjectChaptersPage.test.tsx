import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { chaptersApi, type Chapter, type ChapterList } from '../../api/syllabus.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { SubjectChaptersPage } from './SubjectChaptersPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const chapter = (id: string, title: string, position: number): Chapter => ({
  id,
  title,
  position,
  createdAt: '2026-12-19T09:00:00.000Z',
  updatedAt: '2026-12-19T09:00:00.000Z',
});

const LIST: ChapterList = {
  course: { id: 'c-1', title: 'Python Basics', status: 'published' },
  subject: { id: 's-1', title: 'Basics' },
  items: [chapter('ch-1', 'Variables', 1), chapter('ch-2', 'Types', 2)],
};

function setup(list: ChapterList = LIST, role: 'admin' | 'teacher' = 'teacher') {
  const load = vi.spyOn(chaptersApi, 'list').mockResolvedValue(list);
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/:area/subjects/:subjectId/chapters" element={<SubjectChaptersPage />} />
    </Routes>,
    { auth: authedAs({ role }), route: `/${role}/subjects/s-1/chapters` },
  );
  return { load, user };
}

const chapterNames = (): string[] =>
  within(screen.getByRole('list', { name: 'Chapters' }))
    .getAllByText(/^\d+\. /)
    .map((el) => el.textContent ?? '');

describe('SubjectChaptersPage', () => {
  it('lists chapters in order, with a way back to the course content', async () => {
    const { load } = setup();
    expect(await screen.findByRole('heading', { name: 'Basics — chapters' })).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith('s-1', expect.anything());
    expect(chapterNames()).toEqual(['1. Variables', '2. Types']);
    expect(screen.getByRole('link', { name: '← Python Basics content' })).toHaveAttribute(
      'href',
      '/teacher/courses/c-1/content',
    );
    expect(screen.getByRole('link', { name: 'Lessons of Types' })).toHaveAttribute(
      'href',
      '/teacher/chapters/ch-2/lessons',
    );
  });

  it('adds a chapter and reloads', async () => {
    const { load, user } = setup();
    const create = vi.spyOn(chaptersApi, 'create').mockResolvedValue(chapter('ch-3', 'Input', 3));
    await user.type(await screen.findByLabelText('New chapter'), 'Input');
    await user.click(screen.getByRole('button', { name: 'Add chapter' }));
    expect(create).toHaveBeenCalledWith('s-1', 'Input');
    expect(await screen.findByText('Added “Input”.')).toBeInTheDocument();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('shows a taken title under the field', async () => {
    const { user } = setup();
    vi.spyOn(chaptersApi, 'create').mockRejectedValue(
      new ApiError(
        409,
        'CHAPTER_TITLE_TAKEN',
        'This subject already has a chapter with this title',
        {
          details: {
            fields: [
              { location: 'body', path: 'title', message: 'is already used in this subject' },
            ],
          },
        },
      ),
    );
    await user.type(await screen.findByLabelText('New chapter'), 'variables');
    await user.click(screen.getByRole('button', { name: 'Add chapter' }));
    expect(
      await screen.findByText('This subject already has a chapter with this title'),
    ).toBeInTheDocument();
  });

  it('moves a chapter with the full new order', async () => {
    const { user } = setup();
    const reorder = vi.spyOn(chaptersApi, 'reorder').mockResolvedValue({
      ...LIST,
      items: [chapter('ch-2', 'Types', 1), chapter('ch-1', 'Variables', 2)],
    });
    await user.click(await screen.findByRole('button', { name: 'Move Variables down' }));
    expect(reorder).toHaveBeenCalledWith('s-1', ['ch-2', 'ch-1']);
    await waitFor(() => expect(chapterNames()).toEqual(['1. Types', '2. Variables']));
  });

  it('renames in a dialog and deletes only after confirmation', async () => {
    const { user } = setup();
    const rename = vi.spyOn(chaptersApi, 'rename').mockResolvedValue(chapter('ch-1', 'Names', 1));
    await user.click(await screen.findByRole('button', { name: 'Rename Variables' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename chapter' });
    const field = within(dialog).getByLabelText('Title');
    await user.clear(field);
    await user.type(field, 'Names');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(rename).toHaveBeenCalledWith('s-1', 'ch-1', 'Names');

    const remove = vi.spyOn(chaptersApi, 'remove').mockResolvedValue(undefined);
    await user.click(await screen.findByRole('button', { name: 'Delete Types' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete chapter?' });
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledWith('s-1', 'ch-2');
    expect(await screen.findByText('Deleted “Types”.')).toBeInTheDocument();
  });

  it('an archived course is read-only; admins go back to the admin content page', async () => {
    setup({ ...LIST, course: { ...LIST.course, status: 'archived' } }, 'admin');
    expect(await screen.findByText(/archived: its content is kept/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('New chapter')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^(Move|Rename|Delete) / }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Python Basics content' })).toHaveAttribute(
      'href',
      '/admin/courses/c-1/content',
    );
  });

  it('a subject the teacher may not edit shows the refusal', async () => {
    vi.spyOn(chaptersApi, 'list').mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'You are not assigned to this course'),
    );
    renderWithAuth(
      <Routes>
        <Route path="/teacher/subjects/:subjectId/chapters" element={<SubjectChaptersPage />} />
      </Routes>,
      { auth: authedAs({ role: 'teacher' }), route: '/teacher/subjects/s-1/chapters' },
    );
    expect(await screen.findByText(/could not load this subject's chapters/i)).toBeInTheDocument();
  });
});
