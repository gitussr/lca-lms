import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { api, ApiError, NetworkError } from '../api/client.js';
import { AuthProvider } from './AuthProvider.js';
import type { MeResponse } from './types.js';
import { useAuth } from './useAuth.js';

function Probe() {
  const { status, user, logout } = useAuth();
  return (
    <>
      <span data-testid="status">{status}</span>
      <span data-testid="user">{user ? JSON.stringify(user) : ''}</span>
      <button type="button" onClick={() => void logout()}>
        out
      </button>
    </>
  );
}

const meResponse: MeResponse = {
  user: {
    id: 'u1',
    email: 'asha@example.test',
    fullName: 'Asha Roy',
    role: 'student',
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  profile: { phone: null },
};

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderSignedIn() {
  vi.spyOn(api, 'get').mockResolvedValue(meResponse);
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(/^authenticated$/));
}

describe('AuthProvider logout (F-104)', () => {
  it('calls POST /auth/logout and becomes unauthenticated', async () => {
    await renderSignedIn();
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);

    await act(async () => screen.getByRole('button', { name: 'out' }).click());

    expect(post).toHaveBeenCalledWith('/auth/logout');
    expect(screen.getByTestId('status')).toHaveTextContent(/^unauthenticated$/);
  });

  it('still clears client state when the server cannot be reached', async () => {
    await renderSignedIn();
    vi.spyOn(api, 'post').mockRejectedValue(new NetworkError());
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await act(async () => screen.getByRole('button', { name: 'out' }).click());

    expect(screen.getByTestId('status')).toHaveTextContent(/^unauthenticated$/);
  });
});

describe('AuthProvider session resolution (F-107)', () => {
  it('loads the user from GET /auth/me, profile included', async () => {
    await renderSignedIn();
    expect(api.get).toHaveBeenCalledWith('/auth/me');
    expect(JSON.parse(screen.getByTestId('user').textContent ?? '')).toEqual({
      id: 'u1',
      email: 'asha@example.test',
      fullName: 'Asha Roy',
      role: 'student',
      status: 'active',
      profile: { phone: null },
    });
  });

  it('treats a 401 as quietly signed out', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(
      new ApiError(401, 'UNAUTHORIZED', 'Authentication required'),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent(/^unauthenticated$/),
    );
    expect(warn).not.toHaveBeenCalled();
  });
});
