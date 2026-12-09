import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { api, ApiError } from '../api/client.js';
import { SetPasswordPage } from './SetPasswordPage.js';

const TOKEN = 'abcDEF123_-'.padEnd(43, 'x');

afterEach(() => {
  vi.restoreAllMocks();
});

function Where(): JSX.Element {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.hash}</output>;
}

function renderAt(entry: string) {
  // No per-key delay: these tests type long passphrases, which crept up on the 5 s timeout
  // on a loaded machine.
  const user = userEvent.setup({ delay: null });
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/set-password" element={<SetPasswordPage />} />
        <Route path="/login" element={<h1>Sign in page</h1>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  return { user };
}

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  password: string,
  confirm = password,
) {
  await user.type(screen.getByLabelText(/^new password/i), password);
  await user.type(screen.getByLabelText(/^confirm new password/i), confirm);
  await user.click(screen.getByRole('button', { name: 'Set password' }));
}

describe('SetPasswordPage', () => {
  it('sets the password with the token from the fragment, then offers sign-in', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
    const { user } = renderAt(`/set-password#token=${TOKEN}`);

    // The token is taken out of the address bar straight away.
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/set-password$/);

    await fill(user, 'violet lantern harbour echo');
    expect(post).toHaveBeenCalledWith('/auth/set-password', {
      token: TOKEN,
      newPassword: 'violet lantern harbour echo',
    });
    expect(await screen.findByText(/your password is set/i)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /go to sign in/i }));
    expect(screen.getByRole('heading', { name: 'Sign in page' })).toBeInTheDocument();
  });

  it('checks the two passwords match before sending', async () => {
    const post = vi.spyOn(api, 'post');
    const { user } = renderAt(`/set-password#token=${TOKEN}`);
    await fill(user, 'violet lantern harbour echo', 'something else entirely');
    expect(screen.getByText(/do not match/i)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('shows policy issues under the field and keeps the form', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'New password does not meet the password policy', {
        details: {
          fields: [
            { location: 'body', path: 'newPassword', message: 'must be at least 12 characters' },
          ],
        },
      }),
    );
    const { user } = renderAt(`/set-password#token=${TOKEN}`);
    await fill(user, 'short');
    expect(await screen.findByText(/must be at least 12 characters/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^new password/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('explains a used or expired link', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(400, 'INVALID_SET_PASSWORD_LINK', 'This link is invalid or has expired.'),
    );
    const { user } = renderAt(`/set-password#token=${TOKEN}`);
    await fill(user, 'violet lantern harbour echo');
    expect(await screen.findByText(/already used, or has expired/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument();
  });

  it('says so when the link has no token', () => {
    renderAt('/set-password');
    expect(screen.getByText(/this link is incomplete/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^new password/i)).not.toBeInTheDocument();
  });
});
