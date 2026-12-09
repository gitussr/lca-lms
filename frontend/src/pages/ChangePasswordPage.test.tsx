import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, api } from '../api/client.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';
import { ChangePasswordPage } from './ChangePasswordPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const CURRENT = 'current horse battery staple';
const NEW = 'a brand new passphrase 2026';

function setup() {
  const user = userEvent.setup();
  renderWithAuth(<ChangePasswordPage />, {
    auth: authedAs({ role: 'student' }),
    route: '/account/password',
  });
  // Paste rather than type: typing ~80 characters through MUI fields is slow in jsdom.
  const enter = async (label: RegExp, value: string) => {
    await user.click(screen.getByLabelText(label));
    await user.paste(value);
  };
  const fill = async (current: string, next: string, confirm = next) => {
    await enter(/^current password/i, current);
    await enter(/^new password/i, next);
    await enter(/^confirm new password/i, confirm);
    await user.click(screen.getByRole('button', { name: /^change password$/i }));
  };
  return { user, fill };
}

describe('<ChangePasswordPage> (F-108)', () => {
  it('has three labelled password fields with the right autocomplete hints', () => {
    setup();
    expect(screen.getByLabelText(/^current password/i)).toHaveAttribute(
      'autocomplete',
      'current-password',
    );
    expect(screen.getByLabelText(/^new password/i)).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText(/^confirm new password/i)).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: /show new password/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^change password$/i })).toBeDisabled();
  });

  it('posts both passwords, confirms, and clears the form', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined);
    const { fill } = setup();
    await fill(CURRENT, NEW);

    expect(post).toHaveBeenCalledWith('/auth/change-password', {
      currentPassword: CURRENT,
      newPassword: NEW,
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      /other devices have been signed out/i,
    );
    expect(screen.getByLabelText(/^current password/i)).toHaveValue('');
  });

  it('catches a mismatched confirmation without calling the server', async () => {
    const post = vi.spyOn(api, 'post');
    const { fill } = setup();
    await fill(CURRENT, NEW, `${NEW}!`);

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/new passwords do not match/i)).toBeInTheDocument();
  });

  it('marks the current-password field when it is wrong', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect'),
    );
    const { fill } = setup();
    await fill('not it at all', NEW);

    expect(await screen.findByText(/not your current password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^current password/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it("shows the server's policy issues under the new password", async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'New password does not meet the password policy', {
        details: {
          fields: [{ location: 'body', path: 'newPassword', message: 'password is too common' }],
        },
      }),
    );
    const { fill } = setup();
    await fill(CURRENT, 'password1234');

    expect(await screen.findByText(/password is too common/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^new password/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows other failures (e.g. throttling) in the error panel', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(429, 'TOO_MANY_REQUESTS', 'Too many attempts. Try again later.'),
    );
    const { fill } = setup();
    await fill(CURRENT, NEW);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not change password');
    expect(alert).toHaveTextContent('Too many attempts');
  });
});
