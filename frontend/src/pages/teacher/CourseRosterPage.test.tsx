import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { ApiError } from '../../api/client.js';
import { enrollmentsApi } from '../../api/enrollments.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { CourseRosterPage } from './CourseRosterPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function render() {
  const user = userEvent.setup();
  renderWithAuth(
    <Routes>
      <Route path="/teacher/courses/:id/students" element={<CourseRosterPage />} />
    </Routes>,
    { auth: authedAs({ role: 'teacher' }), route: '/teacher/courses/c-1/students' },
  );
  return { user };
}

describe('CourseRosterPage', () => {
  it('shows names and statuses, no contact details; withdrawn on request', async () => {
    const roster = vi.spyOn(enrollmentsApi, 'roster').mockResolvedValue({
      course: { id: 'c-1', title: 'Python Basics' },
      items: [
        {
          enrollmentId: 'e-1',
          fullName: 'Riya Das',
          status: 'active',
          enrolledAt: '2026-12-18T09:00:00.000Z',
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    const { user } = render();
    expect(
      await screen.findByRole('heading', { name: 'Python Basics — students' }),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Students' });
    expect(within(table).getByText('Riya Das')).toBeInTheDocument();
    expect(within(table).queryByText(/email/i)).not.toBeInTheDocument();
    expect(roster).toHaveBeenCalledWith(
      'c-1',
      expect.objectContaining({ status: undefined, page: 1 }),
      expect.anything(),
    );

    await user.click(screen.getByLabelText(/show withdrawn/i));
    await waitFor(() =>
      expect(roster).toHaveBeenLastCalledWith(
        'c-1',
        expect.objectContaining({ status: 'withdrawn', page: 1 }),
        expect.anything(),
      ),
    );
  });

  it('a course the teacher is not assigned to shows the refusal', async () => {
    vi.spyOn(enrollmentsApi, 'roster').mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'You are not assigned to this course'),
    );
    render();
    expect(await screen.findByText(/could not load the class list/i)).toBeInTheDocument();
    expect(screen.getByText(/do not have access/i)).toBeInTheDocument();
  });
});
