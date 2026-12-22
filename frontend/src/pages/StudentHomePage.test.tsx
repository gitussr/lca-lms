import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../api/client.js';
import { myCoursesApi, type StudentCourse } from '../api/enrollments.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';
import { StudentHomePage } from './StudentHomePage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function course(overrides: Partial<StudentCourse> = {}): StudentCourse {
  return {
    id: 'c-1',
    title: 'Python Basics',
    slug: 'python-basics',
    description: 'Variables, loops and functions.',
    enrolledAt: '2026-12-18T09:00:00.000Z',
    teacherName: 'Meera Sen',
    ...overrides,
  };
}

const render = () =>
  renderWithAuth(<StudentHomePage />, {
    auth: authedAs({ role: 'student', fullName: 'Riya Das' }),
    route: '/',
  });

describe('StudentHomePage', () => {
  it('lists the courses the server allows, with teacher and description', async () => {
    vi.spyOn(myCoursesApi, 'list').mockResolvedValue([
      course(),
      course({ id: 'c-2', title: 'Web Development', teacherName: null, description: null }),
    ]);
    render();
    expect(screen.getByRole('heading', { name: 'Welcome, Riya' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'My courses' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByRole('link', { name: 'Python Basics' })).toHaveAttribute(
      'href',
      '/courses/c-1',
    );
    expect(within(items[0]!).getByText('with Meera Sen')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Variables, loops and functions.')).toBeInTheDocument();
    expect(within(items[1]!).queryByText(/^with /)).not.toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    vi.spyOn(myCoursesApi, 'list').mockResolvedValue([]);
    render();
    expect(await screen.findByText(/not enrolled in any courses yet/i)).toBeInTheDocument();
  });

  it('shows a load error with a retry that loads again', async () => {
    const list = vi
      .spyOn(myCoursesApi, 'list')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Internal server error'))
      .mockResolvedValueOnce([course()]);
    render();
    expect(await screen.findByText(/could not load your courses/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Python Basics')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
