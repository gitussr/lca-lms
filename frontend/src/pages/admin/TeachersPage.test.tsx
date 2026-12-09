import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../../api/client.js';
import { teacherListPath, teachersApi, type Teacher } from '../../api/teachers.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { TeachersPage } from './TeachersPage.js';

/**
 * F-202 reuses the F-201 roster (`AccountsPage`), whose behaviour is covered
 * in `StudentsPage.test.tsx`. These tests pin what is teacher-specific: the
 * wording, and that every call goes to `/admin/teachers`.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

function teacher(overrides: Partial<Teacher> = {}): Teacher {
  return {
    id: 't-1',
    email: 'meera@example.test',
    fullName: 'Meera Sen',
    phone: null,
    status: 'active',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

describe('teachersApi', () => {
  it('calls the teacher endpoints and unwraps { teacher }', async () => {
    expect(teacherListPath({ q: 'meera', page: 1, pageSize: 20 })).toBe(
      '/admin/teachers?q=meera&page=1&pageSize=20',
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({ teacher: teacher() });
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ teacher: teacher() });

    const input = { fullName: 'Meera Sen', email: 'meera@example.test', phone: null };
    expect(await teachersApi.create(input)).toEqual(teacher());
    expect(post).toHaveBeenLastCalledWith('/admin/teachers', input);
    expect(await teachersApi.archive('t-1')).toEqual(teacher());
    expect(post).toHaveBeenLastCalledWith('/admin/teachers/t-1/archive');
    expect(await teachersApi.update('t-1', { fullName: 'M' })).toEqual(teacher());
    expect(patch).toHaveBeenLastCalledWith('/admin/teachers/t-1', { fullName: 'M' });
  });
});

describe('TeachersPage', () => {
  it('lists teachers and speaks of teachers throughout', async () => {
    vi.spyOn(teachersApi, 'list').mockResolvedValue({
      items: [teacher()],
      page: 1,
      pageSize: 20,
      total: 1,
    });
    const archive = vi.spyOn(teachersApi, 'archive').mockResolvedValue(teacher());
    const user = userEvent.setup();
    renderWithAuth(<TeachersPage />, { auth: authedAs({ role: 'admin' }) });

    const table = await screen.findByRole('table', { name: 'Teachers' });
    expect(within(table).getByText('Meera Sen')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Teachers' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Archive Meera Sen' }));
    const confirm = await screen.findByRole('dialog', { name: 'Archive teacher?' });
    await user.click(within(confirm).getByRole('button', { name: 'Archive' }));
    expect(archive).toHaveBeenCalledWith('t-1');
  });

  it('creates a teacher', async () => {
    vi.spyOn(teachersApi, 'list').mockResolvedValue({ items: [], page: 1, pageSize: 20, total: 0 });
    const create = vi.spyOn(teachersApi, 'create').mockResolvedValue(teacher());
    const user = userEvent.setup();
    renderWithAuth(<TeachersPage />, { auth: authedAs({ role: 'admin' }) });

    await screen.findByText(/no teachers yet/i);
    await user.click(screen.getByRole('button', { name: 'Add teacher' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Add teacher' })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/full name/i), 'Meera Sen');
    await user.type(within(dialog).getByLabelText(/^email/i), 'meera@example.test');
    await user.click(within(dialog).getByRole('button', { name: 'Add teacher' }));

    expect(create).toHaveBeenCalledWith({
      fullName: 'Meera Sen',
      email: 'meera@example.test',
      phone: null,
    });
    expect(await screen.findByText(/teacher added/i)).toBeInTheDocument();
  });

  it('issues a set-password link and shows it once', async () => {
    vi.spyOn(teachersApi, 'list').mockResolvedValue({
      items: [
        teacher({ status: 'pending' }),
        teacher({ id: 't-2', fullName: 'Off', status: 'inactive' }),
      ],
      page: 1,
      pageSize: 20,
      total: 2,
    });
    const issue = vi
      .spyOn(teachersApi, 'issuePasswordLink')
      .mockResolvedValue({ token: 'tok_123', expiresAt: '2026-12-12T10:00:00.000Z' });
    const user = userEvent.setup();
    renderWithAuth(<TeachersPage />, { auth: authedAs({ role: 'admin' }) });

    await user.click(await screen.findByRole('button', { name: 'Password link for Meera Sen' }));
    expect(issue).toHaveBeenCalledWith('t-1');
    const dialog = await screen.findByRole('dialog', { name: 'Set-password link' });
    expect(within(dialog).getByLabelText('Link')).toHaveValue(
      `${window.location.origin}/set-password#token=tok_123`,
    );
    expect(
      within(dialog).getByText(/becomes active once they choose a password/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/won.t be shown again/i)).toBeInTheDocument();
    // A deactivated account has to be reactivated first.
    expect(screen.queryByRole('button', { name: 'Password link for Off' })).not.toBeInTheDocument();
  });

  it('shows a load error naming teachers', async () => {
    vi.spyOn(teachersApi, 'list').mockRejectedValue(new Error('offline'));
    renderWithAuth(<TeachersPage />, { auth: authedAs({ role: 'admin' }) });
    expect(await screen.findByText(/could not load teachers/i)).toBeInTheDocument();
  });
});
