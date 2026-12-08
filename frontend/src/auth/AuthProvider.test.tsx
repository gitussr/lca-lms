import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { api, NetworkError } from '../api/client.js';
import { AuthProvider } from './AuthProvider.js';
import { useAuth } from './useAuth.js';

function Probe() {
  const { status, logout } = useAuth();
  return (
    <>
      <span data-testid="status">{status}</span>
      <button type="button" onClick={() => void logout()}>
        out
      </button>
    </>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderSignedIn() {
  vi.spyOn(api, 'get').mockResolvedValue({ user: { id: 'u1', role: 'student', status: 'active' } });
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
