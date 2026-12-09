import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../api/client.js';
import { profileApi, type OwnProfile } from '../api/profile.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';
import { ProfilePage } from './ProfilePage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function profile(overrides: Partial<OwnProfile> = {}): OwnProfile {
  return {
    id: 'u-1',
    email: 'asha@example.test',
    fullName: 'Asha Roy',
    phone: '98765 43210',
    status: 'active',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T09:00:00.000Z',
    ...overrides,
  };
}

function setup(initial = profile()) {
  vi.spyOn(profileApi, 'get').mockResolvedValue(initial);
  const auth = authedAs({ role: 'student' });
  const refresh = vi.spyOn(auth, 'refresh');
  const user = userEvent.setup();
  renderWithAuth(<ProfilePage />, { auth, route: '/profile' });
  return { user, refresh };
}

describe('ProfilePage', () => {
  it('shows the profile, with email read-only', async () => {
    setup();
    expect(await screen.findByLabelText(/full name/i)).toHaveValue('Asha Roy');
    expect(screen.getByLabelText(/phone/i)).toHaveValue('98765 43210');
    expect(screen.getByLabelText(/^email/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('sends only the changed fields and refreshes the signed-in name', async () => {
    const { user, refresh } = setup();
    const update = vi
      .spyOn(profileApi, 'update')
      .mockResolvedValue(profile({ fullName: 'Asha R.' }));
    const name = await screen.findByLabelText(/full name/i);
    await user.clear(name);
    await user.type(name, 'Asha R.');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(update).toHaveBeenCalledWith({ fullName: 'Asha R.' });
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('clears the phone by sending null', async () => {
    const { user, refresh } = setup();
    const update = vi.spyOn(profileApi, 'update').mockResolvedValue(profile({ phone: null }));
    await user.clear(await screen.findByLabelText(/phone/i));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(update).toHaveBeenCalledWith({ phone: null });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('shows a server validation error under the field', async () => {
    const { user } = setup();
    vi.spyOn(profileApi, 'update').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', {
        details: { fields: [{ location: 'body', path: 'phone', message: 'must match pattern' }] },
      }),
    );
    const phone = await screen.findByLabelText(/phone/i);
    await user.clear(phone);
    await user.type(phone, 'abc');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/must match pattern/i)).toBeInTheDocument();
    expect(phone).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows a load error with a retry', async () => {
    vi.spyOn(profileApi, 'get').mockRejectedValue(
      new ApiError(500, 'INTERNAL', 'Internal server error'),
    );
    renderWithAuth(<ProfilePage />, { auth: authedAs({ role: 'student' }) });
    expect(await screen.findByText(/could not load your profile/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
