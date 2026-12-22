import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from './AppRoutes.js';
import { studentsApi } from './api/students.js';
import { teachersApi } from './api/teachers.js';
import { coursesApi } from './api/courses.js';
import { adminDashboardApi, teacherDashboardApi } from './api/dashboards.js';
import { myDashboardApi } from './api/enrollments.js';
import { profileApi, type AssignedCourse } from './api/profile.js';
import { AuthContext } from './auth/auth-context.js';
import { authedAs, fakeAuth } from './test/renderWithAuth.js';
import type { AuthContextValue } from './auth/auth-context.js';

function renderRoute(path: string, auth: AuthContextValue) {
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

function mockProfile(courses?: AssignedCourse[]) {
  vi.spyOn(profileApi, 'get').mockResolvedValue({
    profile: {
      id: 'u-test',
      email: 'u-test@example.test',
      fullName: 'Test User',
      phone: null,
      status: 'active',
      createdAt: '2026-12-09T09:00:00.000Z',
      updatedAt: '2026-12-09T09:00:00.000Z',
    },
    ...(courses ? { courses } : {}),
  });
}

describe('AppRoutes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serves /login publicly', () => {
    renderRoute('/login', fakeAuth());
    expect(screen.getByRole('heading', { name: /sign in to lca lms/i })).toBeInTheDocument();
  });

  it('serves /set-password publicly', () => {
    renderRoute('/set-password#token=abc', fakeAuth());
    expect(screen.getByRole('heading', { name: /choose your password/i })).toBeInTheDocument();
  });

  it('gates the student area behind auth', () => {
    renderRoute('/', fakeAuth({ status: 'unauthenticated' }));
    expect(screen.getByRole('heading', { name: /sign in to lca lms/i })).toBeInTheDocument();
  });

  it('renders the student shell + home for a student', () => {
    vi.spyOn(myDashboardApi, 'get').mockResolvedValue({
      courses: [],
      continueLearning: null,
      upcomingLiveClasses: [],
    });
    renderRoute('/', authedAs({ role: 'student' }));
    expect(screen.getByTestId('shell-area')).toHaveTextContent('Student');
    expect(screen.getByRole('heading', { name: /welcome/i })).toBeInTheDocument();
  });

  it('serves the student profile page with the student nav', async () => {
    mockProfile();
    renderRoute('/profile', authedAs({ role: 'student' }));
    const nav = screen.getByRole('navigation', { name: /student navigation/i });
    expect(within(nav).getByRole('link', { name: 'My profile' })).toHaveAttribute(
      'href',
      '/profile',
    );
    expect(await screen.findByRole('heading', { name: 'My profile' })).toBeInTheDocument();
  });

  it('keeps the student profile page out of reach for a teacher', () => {
    renderRoute('/profile', authedAs({ role: 'teacher' }));
    expect(screen.queryByRole('heading', { name: 'My profile' })).not.toBeInTheDocument();
  });

  it('serves the teacher dashboard', async () => {
    vi.spyOn(teacherDashboardApi, 'get').mockResolvedValue({
      courses: [],
      upcomingLiveClasses: [],
      progressSnapshot: null,
    });
    renderRoute('/teacher', authedAs({ role: 'teacher' }));
    expect(await screen.findByText(/not assigned to any courses yet/i)).toBeInTheDocument();
  });

  it('serves the teacher profile page with the teacher nav', async () => {
    mockProfile([]);
    renderRoute('/teacher/profile', authedAs({ role: 'teacher' }));
    const nav = screen.getByRole('navigation', { name: /teacher navigation/i });
    expect(within(nav).getByRole('link', { name: 'My profile' })).toHaveAttribute(
      'href',
      '/teacher/profile',
    );
    expect(await screen.findByRole('heading', { name: 'My profile' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My courses' })).toBeInTheDocument();
  });

  it('keeps the teacher profile page out of reach for a student', () => {
    renderRoute('/teacher/profile', authedAs({ role: 'student' }));
    expect(screen.queryByRole('heading', { name: 'My courses' })).not.toBeInTheDocument();
  });

  it('keeps the admin area out of reach for a student', () => {
    vi.spyOn(myDashboardApi, 'get').mockResolvedValue({
      courses: [],
      continueLearning: null,
      upcomingLiveClasses: [],
    });
    renderRoute('/admin', authedAs({ role: 'student' }));
    expect(screen.queryByRole('heading', { name: 'Recent activity' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /welcome/i })).toBeInTheDocument();
  });

  it('serves the admin dashboard', async () => {
    vi.spyOn(adminDashboardApi, 'get').mockResolvedValue({
      counts: { students: 0, teachers: 0, courses: 0, activeEnrollments: 0 },
      recentActivity: [],
    });
    renderRoute('/admin', authedAs({ role: 'admin' }));
    expect(await screen.findByRole('heading', { name: 'Recent activity' })).toBeInTheDocument();
  });

  it('serves the admin students page with the admin nav', async () => {
    vi.spyOn(studentsApi, 'list').mockResolvedValue({ items: [], page: 1, pageSize: 20, total: 0 });
    renderRoute('/admin/students', authedAs({ role: 'admin' }));
    expect(screen.getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: /admin navigation/i });
    expect(within(nav).getByRole('link', { name: 'Students' })).toHaveAttribute(
      'href',
      '/admin/students',
    );
    await screen.findByText(/no students yet/i);
  });

  it('keeps the students page out of reach for a teacher', () => {
    renderRoute('/admin/students', authedAs({ role: 'teacher' }));
    expect(screen.queryByRole('heading', { name: 'Students' })).not.toBeInTheDocument();
  });

  it('serves the admin teachers page with the admin nav', async () => {
    vi.spyOn(teachersApi, 'list').mockResolvedValue({ items: [], page: 1, pageSize: 20, total: 0 });
    renderRoute('/admin/teachers', authedAs({ role: 'admin' }));
    expect(screen.getByRole('heading', { name: 'Teachers' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByRole('link', { name: 'Teachers' })).toHaveAttribute(
      'href',
      '/admin/teachers',
    );
    await screen.findByText(/no teachers yet/i);
  });

  it('serves the admin courses page with the admin nav', async () => {
    vi.spyOn(coursesApi, 'list').mockResolvedValue({ items: [], page: 1, pageSize: 20, total: 0 });
    renderRoute('/admin/courses', authedAs({ role: 'admin' }));
    expect(screen.getByRole('heading', { name: 'Courses' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: /admin navigation/i });
    expect(within(nav).getByRole('link', { name: 'Courses' })).toHaveAttribute(
      'href',
      '/admin/courses',
    );
    await screen.findByText(/no courses yet/i);
  });

  it('keeps the courses admin page out of reach for a teacher', () => {
    renderRoute('/admin/courses', authedAs({ role: 'teacher' }));
    expect(screen.queryByRole('heading', { name: 'Courses' })).not.toBeInTheDocument();
  });

  it('keeps the teachers page out of reach for a teacher', () => {
    renderRoute('/admin/teachers', authedAs({ role: 'teacher' }));
    expect(screen.queryByRole('heading', { name: 'Teachers' })).not.toBeInTheDocument();
  });

  it('shows the not-found page for an unknown path', () => {
    renderRoute('/does-not-exist', authedAs({ role: 'admin' }));
    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
  });
});
