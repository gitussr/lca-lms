import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, api } from '../api/client.js';
import { renderWithAuth } from '../test/renderWithAuth.js';
import { LoginPage } from './LoginPage.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('<LoginPage>', () => {
  it('renders labelled email and password fields and a sign-in button', () => {
    renderWithAuth(<LoginPage />, { route: '/login' });
    expect(screen.getByRole('heading', { name: /sign in to lca lms/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText(/^password/i)).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: /^sign in$/i })).toBeEnabled();
  });

  it('toggles password visibility', async () => {
    const user = userEvent.setup();
    renderWithAuth(<LoginPage />, { route: '/login' });
    const toggle = screen.getByRole('button', { name: /show password/i });
    await user.click(toggle);
    expect(screen.getByLabelText(/^password/i)).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows one generic message for rejected credentials', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password', { requestId: 'r-1' }),
    );
    renderWithAuth(<LoginPage />, { route: '/login' });

    await user.type(screen.getByLabelText(/email/i), 'a@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'wrong-password');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not sign in');
    expect(alert).toHaveTextContent('Incorrect email or password.');
    expect(alert).toHaveTextContent('r-1');
    expect(api.post).toHaveBeenCalledWith('/auth/login', {
      email: 'a@example.com',
      password: 'wrong-password',
    });
  });
});
