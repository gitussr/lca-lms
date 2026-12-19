import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { subjectsApi, type Subject, type SubjectList } from '../../api/syllabus.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { CourseContentPage } from './CourseContentPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const subject = (id: string, title: string, position: number): Subject => ({
  id,
  title,
  position,
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
});

const LIST: SubjectList = {
  course: { id: 'c-1', title: 'Python Basics', status: 'published' },
  items: [subject('s-1', 'Basics', 1), subject('s-2', 'Loops', 2), subject('s-3', 'Functions', 3)],
};

function setup(list: SubjectList = LIST, role: 'admin' | 'teacher' = 'teacher') {
  const load = vi.spyOn(subjectsApi, 'list').mockResolvedValue(list);
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/:area/courses/:id/content" element={<CourseContentPage />} />
    </Routes>,
    { auth: authedAs({ role }), route: `/${role}/courses/c-1/content` },
  );
  return { load, user };
}

const subjectNames = (): string[] =>
  within(screen.getByRole('list', { name: 'Subjects' }))
    .getAllByText(/^\d+\. /)
    .map((el) => el.textContent ?? '');

describe('CourseContentPage', () => {
  it('lists subjects in order, with a way back for teachers', async () => {
    setup();
    expect(
      await screen.findByRole('heading', { name: 'Python Basics — content' }),
    ).toBeInTheDocument();
    expect(subjectNames()).toEqual(['1. Basics', '2. Loops', '3. Functions']);
    expect(screen.getByRole('link', { name: '← My courses' })).toHaveAttribute(
      'href',
      '/teacher/profile',
    );
    expect(screen.getByRole('button', { name: 'Move Basics up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Functions down' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Chapters of Loops' })).toHaveAttribute(
      'href',
      '/teacher/subjects/s-2/chapters',
    );
  });

  it('adds a subject and reloads', async () => {
    const { load, user } = setup();
    const create = vi.spyOn(subjectsApi, 'create').mockResolvedValue(subject('s-4', 'Files', 4));
    await user.type(await screen.findByLabelText('New subject'), 'Files');
    await user.click(screen.getByRole('button', { name: 'Add subject' }));
    expect(create).toHaveBeenCalledWith('c-1', 'Files');
    expect(await screen.findByText('Added “Files”.')).toBeInTheDocument();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('shows a taken title under the field', async () => {
    const { user } = setup();
    vi.spyOn(subjectsApi, 'create').mockRejectedValue(
      new ApiError(
        409,
        'SUBJECT_TITLE_TAKEN',
        'This course already has a subject with this title',
        {
          details: {
            fields: [
              { location: 'body', path: 'title', message: 'is already used in this course' },
            ],
          },
        },
      ),
    );
    await user.type(await screen.findByLabelText('New subject'), 'basics');
    await user.click(screen.getByRole('button', { name: 'Add subject' }));
    expect(
      await screen.findByText('This course already has a subject with this title'),
    ).toBeInTheDocument();
  });

  it('moves a subject with the full new order', async () => {
    const { user } = setup();
    const reorder = vi.spyOn(subjectsApi, 'reorder').mockResolvedValue({
      ...LIST,
      items: [subject('s-2', 'Loops', 1), subject('s-1', 'Basics', 2), LIST.items[2]!],
    });
    await user.click(await screen.findByRole('button', { name: 'Move Loops up' }));
    expect(reorder).toHaveBeenCalledWith('c-1', ['s-2', 's-1', 's-3']);
    await waitFor(() => expect(subjectNames()[0]).toBe('1. Loops'));
  });

  it('renames in a dialog', async () => {
    const { user } = setup();
    const rename = vi
      .spyOn(subjectsApi, 'rename')
      .mockResolvedValue(subject('s-1', 'Getting started', 1));
    await user.click(await screen.findByRole('button', { name: 'Rename Basics' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename subject' });
    const field = within(dialog).getByLabelText('Title');
    await user.clear(field);
    await user.type(field, 'Getting started');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(rename).toHaveBeenCalledWith('c-1', 's-1', 'Getting started');
  });

  it('deletes only after confirmation', async () => {
    const { user } = setup();
    const remove = vi.spyOn(subjectsApi, 'remove').mockResolvedValue(undefined);
    await user.click(await screen.findByRole('button', { name: 'Delete Loops' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete subject?' });
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledWith('c-1', 's-2');
    expect(await screen.findByText('Deleted “Loops”.')).toBeInTheDocument();
  });

  it('an archived course is read-only; admins go back to Courses', async () => {
    setup({ ...LIST, course: { ...LIST.course, status: 'archived' } }, 'admin');
    expect(await screen.findByText(/archived: its content is kept/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('New subject')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^(Move|Rename|Delete) / }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Courses' })).toHaveAttribute(
      'href',
      '/admin/courses',
    );
    expect(screen.getByRole('link', { name: 'Chapters of Basics' })).toHaveAttribute(
      'href',
      '/admin/subjects/s-1/chapters',
    );
  });

  it('a course the teacher may not edit shows the refusal', async () => {
    vi.spyOn(subjectsApi, 'list').mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'You are not assigned to this course'),
    );
    renderWithAuth(
      <Routes>
        <Route path="/teacher/courses/:id/content" element={<CourseContentPage />} />
      </Routes>,
      { auth: authedAs({ role: 'teacher' }), route: '/teacher/courses/c-1/content' },
    );
    expect(await screen.findByText(/could not load this course's content/i)).toBeInTheDocument();
  });
});
