import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { coursesApi, type Course } from '../../api/courses.js';
import { enrollmentsApi, type Enrollment } from '../../api/enrollments.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { CourseStudentsPage } from './CourseStudentsPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const COURSE: Course = {
  id: 'c-1',
  title: 'Python Basics',
  slug: 'python-basics',
  description: null,
  status: 'published',
  createdAt: '2026-12-09T09:00:00.000Z',
  updatedAt: '2026-12-09T09:00:00.000Z',
  archivedAt: null,
  teachers: [],
};

function enrollment(overrides: Partial<Enrollment> = {}, name = 'Riya Das'): Enrollment {
  return {
    id: 'e-1',
    status: 'active',
    enrolledAt: '2026-12-18T09:00:00.000Z',
    createdAt: '2026-12-18T09:00:00.000Z',
    updatedAt: '2026-12-18T09:00:00.000Z',
    student: { id: 's-1', fullName: name, email: 'riya@example.test', status: 'active' },
    course: { id: 'c-1', title: 'Python Basics', slug: 'python-basics', status: 'published' },
    ...overrides,
  };
}

function setup(items: Enrollment[] = [enrollment()], course: Course = COURSE) {
  vi.spyOn(coursesApi, 'get').mockResolvedValue(course);
  const list = vi
    .spyOn(enrollmentsApi, 'list')
    .mockResolvedValue({ items, page: 1, pageSize: 20, total: items.length });
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/admin/courses/:id/students" element={<CourseStudentsPage />} />
    </Routes>,
    { auth: authedAs({ role: 'admin' }), route: '/admin/courses/c-1/students' },
  );
  return { list, user };
}

describe('CourseStudentsPage', () => {
  it("lists the course's enrollments with their status", async () => {
    const { list } = setup([
      enrollment(),
      enrollment({ id: 'e-2', status: 'suspended' }, 'Arjun Mehta'),
    ]);
    expect(
      await screen.findByRole('heading', { name: 'Python Basics — students' }),
    ).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Enrolled students' });
    expect(within(table).getByText('Riya Das')).toBeInTheDocument();
    expect(within(table).getByText('Suspended')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: 'c-1', page: 1 }),
      expect.anything(),
    );
  });

  it('suspends from the row menu in one step', async () => {
    const { list, user } = setup();
    const setStatus = vi.spyOn(enrollmentsApi, 'setStatus').mockResolvedValue(enrollment());
    await user.click(await screen.findByRole('button', { name: 'Change status for Riya Das' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByText('Reactivate')).not.toBeInTheDocument();
    await user.click(within(menu).getByRole('menuitem', { name: 'Suspend' }));
    expect(setStatus).toHaveBeenCalledWith('e-1', 'suspended');
    expect(await screen.findByText('Riya Das is suspended.')).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('withdraws only after confirmation', async () => {
    const { user } = setup();
    const setStatus = vi.spyOn(enrollmentsApi, 'setStatus').mockResolvedValue(enrollment());
    await user.click(await screen.findByRole('button', { name: 'Change status for Riya Das' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Withdraw…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw student?' });
    expect(setStatus).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    expect(setStatus).toHaveBeenCalledWith('e-1', 'withdrawn');
  });

  it('shows a refused reactivation as an error', async () => {
    const { user } = setup([enrollment({ status: 'suspended' })]);
    vi.spyOn(enrollmentsApi, 'setStatus').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed'),
    );
    await user.click(await screen.findByRole('button', { name: 'Change status for Riya Das' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reactivate' }));
    expect(await screen.findByText('Request validation failed')).toBeInTheDocument();
  });

  it('filters by status from page 1', async () => {
    const { list, user } = setup();
    await screen.findByText('Riya Das');
    await user.click(screen.getByLabelText('Status'));
    await user.click(await screen.findByRole('option', { name: 'Withdrawn' }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'withdrawn', page: 1 }),
        expect.anything(),
      ),
    );
  });

  it('an archived course is read-only', async () => {
    setup([enrollment()], { ...COURSE, status: 'archived' });
    expect(await screen.findByText(/archived: its enrollments are kept/i)).toBeInTheDocument();
    await screen.findByText('Riya Das');
    expect(screen.queryByRole('button', { name: /change status/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enroll student' })).not.toBeInTheDocument();
  });
});
