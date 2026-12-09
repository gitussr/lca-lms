import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api/client.js';
import {
  studentListPath,
  studentsApi,
  type Student,
  type StudentPage,
} from '../../api/students.js';
import { authedAs, renderWithAuth } from '../../test/renderWithAuth.js';
import { StudentsPage } from './StudentsPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: 's-1',
    email: 'asha@example.test',
    fullName: 'Asha Roy',
    phone: null,
    status: 'active',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    archivedAt: null,
    ...overrides,
  };
}

function page(items: Student[], total = items.length): StudentPage {
  return { items, page: 1, pageSize: 20, total };
}

function setup(initial: StudentPage = page([student()])) {
  const list = vi.spyOn(studentsApi, 'list').mockResolvedValue(initial);
  const user = userEvent.setup();
  renderWithAuth(<StudentsPage />, { auth: authedAs({ role: 'admin' }), route: '/admin/students' });
  return { list, user };
}

describe('studentListPath', () => {
  it('only sends the filters that are set', () => {
    expect(studentListPath({ page: 1, pageSize: 20 })).toBe('/admin/students?page=1&pageSize=20');
    expect(
      studentListPath({
        q: ' asha ',
        status: 'pending',
        includeArchived: true,
        page: 2,
        pageSize: 10,
      }),
    ).toBe('/admin/students?q=asha&status=pending&includeArchived=true&page=2&pageSize=10');
  });
});

describe('StudentsPage', () => {
  it('lists students with their status', async () => {
    setup(page([student(), student({ id: 's-2', fullName: 'Ravi', status: 'pending' })]));
    const table = await screen.findByRole('table', { name: 'Students' });
    expect(within(table).getByText('Asha Roy')).toBeInTheDocument();
    expect(within(table).getByText('Pending')).toBeInTheDocument();
    expect(within(table).getByText('Active')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    setup(page([]));
    expect(await screen.findByText(/no students yet/i)).toBeInTheDocument();
  });

  it('searches after the user stops typing, from page 1', async () => {
    const { list, user } = setup();
    await screen.findByText('Asha Roy');
    await user.type(screen.getByLabelText(/search name or email/i), 'ravi');
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'ravi', page: 1 }),
        expect.anything(),
      ),
    );
  });

  it('creates a student and reloads the list', async () => {
    const { list, user } = setup(page([]));
    const create = vi.spyOn(studentsApi, 'create').mockResolvedValue(student());
    await screen.findByText(/no students yet/i);

    await user.click(screen.getByRole('button', { name: 'Add student' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/full name/i), 'Asha Roy');
    await user.type(within(dialog).getByLabelText(/^email/i), 'asha@example.test');
    await user.click(within(dialog).getByRole('button', { name: 'Add student' }));

    expect(create).toHaveBeenCalledWith({
      fullName: 'Asha Roy',
      email: 'asha@example.test',
      phone: null,
    });
    expect(await screen.findByText(/student added/i)).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('shows a duplicate email under the email field', async () => {
    const { user } = setup(page([]));
    vi.spyOn(studentsApi, 'create').mockRejectedValue(
      new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists', {
        details: { fields: [{ location: 'body', path: 'email', message: 'is already in use' }] },
      }),
    );
    await screen.findByText(/no students yet/i);
    await user.click(screen.getByRole('button', { name: 'Add student' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/full name/i), 'Asha');
    await user.type(within(dialog).getByLabelText(/^email/i), 'asha@example.test');
    await user.click(within(dialog).getByRole('button', { name: 'Add student' }));

    expect(await within(dialog).findByText(/already used by another account/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^email/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows server validation errors under the matching field', async () => {
    const { user } = setup(page([]));
    vi.spyOn(studentsApi, 'create').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', {
        details: { fields: [{ location: 'body', path: 'phone', message: 'must match pattern' }] },
      }),
    );
    await screen.findByText(/no students yet/i);
    await user.click(screen.getByRole('button', { name: 'Add student' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/full name/i), 'Asha');
    await user.type(within(dialog).getByLabelText(/^email/i), 'asha@example.test');
    await user.type(within(dialog).getByLabelText(/phone/i), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Add student' }));

    expect(await within(dialog).findByText(/must match pattern/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/phone/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('edits a student with the form prefilled', async () => {
    const { user } = setup(page([student({ phone: '123' })]));
    const update = vi.spyOn(studentsApi, 'update').mockResolvedValue(student());
    await user.click(await screen.findByRole('button', { name: 'Edit Asha Roy' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText(/full name/i);
    expect(name).toHaveValue('Asha Roy');
    await user.clear(name);
    await user.type(name, 'Asha R.');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(update).toHaveBeenCalledWith('s-1', {
      fullName: 'Asha R.',
      email: 'asha@example.test',
      phone: '123',
    });
  });

  it('deactivates an active student and activates an inactive one', async () => {
    const { user } = setup(
      page([student(), student({ id: 's-2', fullName: 'Ravi', status: 'inactive' })]),
    );
    const setStatus = vi.spyOn(studentsApi, 'setStatus').mockResolvedValue({ status: 'inactive' });

    await user.click(await screen.findByRole('button', { name: 'Deactivate Asha Roy' }));
    expect(setStatus).toHaveBeenCalledWith('s-1', 'inactive');
    expect(await screen.findByText(/deactivated and signed out/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Activate Ravi' }));
    expect(setStatus).toHaveBeenCalledWith('s-2', 'active');
  });

  it('offers no activation for a pending student, and nothing for an archived one', async () => {
    setup(
      page([
        student({ status: 'pending' }),
        student({ id: 's-2', fullName: 'Old', archivedAt: '2026-12-01T00:00:00.000Z' }),
      ]),
    );
    await screen.findByText('Asha Roy');
    expect(screen.queryByRole('button', { name: 'Activate Asha Roy' })).not.toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Old' })).not.toBeInTheDocument();
  });

  it('archives only after confirmation', async () => {
    const { user } = setup();
    const archive = vi.spyOn(studentsApi, 'archive').mockResolvedValue(student());
    await user.click(await screen.findByRole('button', { name: 'Archive Asha Roy' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/will be signed out/i)).toBeInTheDocument();
    expect(archive).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    expect(archive).toHaveBeenCalledWith('s-1');
  });

  it('reports a failed action without losing the list', async () => {
    const { user } = setup();
    vi.spyOn(studentsApi, 'setStatus').mockRejectedValue(
      new ApiError(
        403,
        'CANNOT_CHANGE_OWN_STATUS',
        'You cannot change the status of your own account',
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Deactivate Asha Roy' }));
    expect(await screen.findByText(/do not have access/i)).toBeInTheDocument();
    expect(screen.getByText('Asha Roy')).toBeInTheDocument();
  });

  it('shows a load error with a retry', async () => {
    vi.spyOn(studentsApi, 'list').mockRejectedValue(
      new ApiError(500, 'INTERNAL', 'Internal server error'),
    );
    renderWithAuth(<StudentsPage />, { auth: authedAs({ role: 'admin' }) });
    expect(await screen.findByText(/could not load students/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
