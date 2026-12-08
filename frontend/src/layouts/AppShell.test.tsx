import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppShell } from './AppShell.js';
import { authedAs, renderWithAuth } from '../test/renderWithAuth.js';

describe('<AppShell>', () => {
  it('shows the signed-in user and signs out through the auth context', async () => {
    const user = userEvent.setup();
    const logout = vi.fn().mockResolvedValue(undefined);
    renderWithAuth(<AppShell area="Student" />, {
      auth: { ...authedAs({ role: 'student', fullName: 'Asha Roy' }), logout },
    });

    expect(screen.getByText('Asha Roy')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /sign out/i }));
    expect(logout).toHaveBeenCalledOnce();
  });

  it.each([
    ['student', '/account/password'],
    ['teacher', '/teacher/account/password'],
    ['admin', '/admin/account/password'],
  ] as const)('links a %s to the change-password page in their own area', (role, href) => {
    renderWithAuth(<AppShell area="Area" />, { auth: authedAs({ role }) });
    expect(screen.getByRole('link', { name: /change password/i })).toHaveAttribute('href', href);
  });
});
