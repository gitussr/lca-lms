import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import { adminDashboardApi, type AdminDashboard } from '../../api/dashboards.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { AdminHomePage } from './AdminHomePage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const at = '2026-12-22T09:00:00.000Z';
const dashboard = (overrides: Partial<AdminDashboard> = {}): AdminDashboard => ({
  counts: { students: 12, teachers: 3, courses: 4, activeEnrollments: 25 },
  recentActivity: [
    {
      type: 'enrollment',
      action: 'created',
      id: 'e-1',
      name: 'Riya Das',
      course: { id: 'c-1', title: 'Python Basics' },
      at,
    },
    { type: 'course', action: 'updated', id: 'c-1', name: 'Python Basics', course: null, at },
  ],
  ...overrides,
});

const render = () =>
  renderWithAuth(<AdminHomePage />, {
    auth: authedAs({ role: 'admin', fullName: 'Asha Pal' }),
    route: '/admin',
  });

describe('AdminHomePage', () => {
  it('shows the totals, linked to their lists, and the recent activity in order', async () => {
    vi.spyOn(adminDashboardApi, 'get').mockResolvedValue(dashboard());
    render();
    const totals = within(await screen.findByRole('list', { name: 'Totals' }));
    expect(totals.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '12Students',
      '3Teachers',
      '4Courses',
      '25Active enrollments',
    ]);
    expect(totals.getByRole('link', { name: 'Students' })).toHaveAttribute(
      'href',
      '/admin/students',
    );
    const items = within(screen.getByRole('list', { name: 'Recent activity' })).getAllByRole(
      'listitem',
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Riya Das in Python BasicsStudent enrolled');
    expect(items[1]).toHaveTextContent('Python BasicsCourse updated');
  });

  it('explains an empty activity list', async () => {
    vi.spyOn(adminDashboardApi, 'get').mockResolvedValue(dashboard({ recentActivity: [] }));
    render();
    expect(await screen.findByText(/nothing yet/i)).toBeInTheDocument();
  });

  it('shows a load error with a retry that loads again', async () => {
    vi.spyOn(adminDashboardApi, 'get')
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Internal server error'))
      .mockResolvedValueOnce(dashboard());
    render();
    expect(await screen.findByText(/could not load the dashboard/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Active enrollments')).toBeInTheDocument();
  });
});
