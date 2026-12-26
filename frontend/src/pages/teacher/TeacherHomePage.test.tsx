import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import {
  teacherDashboardApi,
  type TeacherDashboard,
  type TeacherDashboardCourse,
} from '../../api/dashboards.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { TeacherHomePage } from './TeacherHomePage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const course = (overrides: Partial<TeacherDashboardCourse> = {}): TeacherDashboardCourse => ({
  id: 'c-1',
  title: 'Python Basics',
  slug: 'python-basics',
  status: 'published',
  isPrimary: true,
  activeStudents: 12,
  ...overrides,
});
const dashboard = (...courses: TeacherDashboardCourse[]): TeacherDashboard => ({
  courses,
  upcomingLiveClasses: [],
  progressSnapshot: null,
});
const render = () =>
  renderWithAuth(<TeacherHomePage />, {
    auth: authedAs({ role: 'teacher', fullName: 'Meera Sen' }),
    route: '/teacher',
  });

describe('TeacherHomePage', () => {
  it('shows each course with its active students and links', async () => {
    vi.spyOn(teacherDashboardApi, 'get').mockResolvedValue(
      dashboard(
        course(),
        course({ id: 'c-2', title: 'Web', status: 'draft', isPrimary: false, activeStudents: 1 }),
      ),
    );
    render();
    expect(screen.getByRole('heading', { name: 'Welcome, Meera' })).toBeInTheDocument();
    const items = within(await screen.findByRole('list', { name: 'My courses' })).getAllByRole(
      'listitem',
    );
    expect(items).toHaveLength(2);
    const first = within(items[0]!);
    expect(first.getByText('12 active students')).toBeInTheDocument();
    expect(first.getByText('Published')).toBeInTheDocument();
    expect(first.getByText('Primary teacher')).toBeInTheDocument();
    expect(first.getByRole('link', { name: 'Content of Python Basics' })).toHaveAttribute(
      'href',
      '/teacher/courses/c-1/content',
    );
    expect(first.getByRole('link', { name: 'Students of Python Basics' })).toHaveAttribute(
      'href',
      '/teacher/courses/c-1/students',
    );
    const second = within(items[1]!);
    expect(second.getByText('1 active student')).toBeInTheDocument();
    expect(second.getByText('Draft')).toBeInTheDocument();
    expect(second.queryByText('Primary teacher')).not.toBeInTheDocument();
    // Hidden while there is nothing to put in them.
    expect(screen.queryByText(/upcoming live classes|progress/i)).not.toBeInTheDocument();
    expect(first.getByRole('link', { name: 'Live classes of Python Basics' })).toHaveAttribute(
      'href',
      '/teacher/courses/c-1/live-classes',
    );
  });

  it('shows upcoming live classes with the meeting link', async () => {
    vi.spyOn(teacherDashboardApi, 'get').mockResolvedValue({
      ...dashboard(course()),
      upcomingLiveClasses: [
        {
          id: 'lc-1',
          title: 'Loops, live',
          course: { id: 'c-1', title: 'Python Basics' },
          lesson: null,
          hostName: 'Meera Sen',
          startsAt: '2099-01-10T10:00:00.000Z',
          endsAt: '2099-01-10T11:00:00.000Z',
          status: 'scheduled',
          inApp: false,
          meetingUrl: 'https://meet.example/abc',
        },
      ],
    });
    render();
    const list = within(await screen.findByRole('list', { name: 'Upcoming live classes' }));
    expect(list.getByText(/Python Basics · with Meera Sen/)).toBeInTheDocument();
    expect(list.getByRole('link', { name: /open meeting: loops, live/i })).toHaveAttribute(
      'href',
      'https://meet.example/abc',
    );
  });

  it('shows an empty state', async () => {
    vi.spyOn(teacherDashboardApi, 'get').mockResolvedValue(dashboard());
    render();
    expect(await screen.findByText(/not assigned to any courses yet/i)).toBeInTheDocument();
  });

  it('shows a load error with a retry that loads again', async () => {
    vi.spyOn(teacherDashboardApi, 'get')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Internal server error'))
      .mockResolvedValueOnce(dashboard(course()));
    render();
    expect(await screen.findByText(/could not load your courses/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Python Basics')).toBeInTheDocument();
  });
});
