import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../api/client.js';
import { mySyllabusApi, type StudentSyllabus } from '../api/syllabus.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';
import { StudentCoursePage } from './StudentCoursePage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const SYLLABUS: StudentSyllabus = {
  course: { id: 'c-1', title: 'Python Basics' },
  subjects: [
    {
      id: 's-1',
      title: 'Basics',
      chapters: [
        {
          id: 'ch-1',
          title: 'Variables',
          lessons: [
            { id: 'l-1', title: 'Naming' },
            { id: 'l-2', title: 'Scope' },
          ],
        },
      ],
    },
    {
      id: 's-2',
      title: 'Loops',
      chapters: [{ id: 'ch-2', title: 'For loops', lessons: [{ id: 'l-3', title: 'Range' }] }],
    },
  ],
};

const render = () =>
  renderWithAuth(
    <Routes>
      <Route path="/courses/:courseId" element={<StudentCoursePage />} />
    </Routes>,
    { auth: authedAs({ role: 'student' }), route: '/courses/c-1' },
  );

describe('StudentCoursePage', () => {
  it('shows subjects, chapters and lessons in order', async () => {
    const get = vi.spyOn(mySyllabusApi, 'get').mockResolvedValue(SYLLABUS);
    render();
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Python Basics');
    expect(get).toHaveBeenCalledWith('c-1', expect.anything());
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Basics',
      'Loops',
    ]);
    const lessons = within(screen.getByRole('list', { name: 'Lessons in Variables' }));
    expect(lessons.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Naming',
      'Scope',
    ]);
    expect(lessons.getByRole('link', { name: 'Scope' })).toHaveAttribute('href', '/lessons/l-2');
    expect(screen.getByRole('link', { name: '← My courses' })).toHaveAttribute('href', '/');
  });

  it('says so when nothing is published yet', async () => {
    vi.spyOn(mySyllabusApi, 'get').mockResolvedValue({ ...SYLLABUS, subjects: [] });
    render();
    expect(await screen.findByText('This course has no lessons yet.')).toBeInTheDocument();
  });

  it('a course the student may not open is unavailable, with no retry', async () => {
    vi.spyOn(mySyllabusApi, 'get').mockRejectedValue(
      new ApiError(404, 'NOT_FOUND', 'Course not found'),
    );
    render();
    expect(await screen.findByText('This course isn’t available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← My courses' })).toBeInTheDocument();
  });

  it('another failure can be retried', async () => {
    vi.spyOn(mySyllabusApi, 'get')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'Oops'))
      .mockResolvedValueOnce(SYLLABUS);
    render();
    await userEvent.setup().click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Naming')).toBeInTheDocument();
  });
});
