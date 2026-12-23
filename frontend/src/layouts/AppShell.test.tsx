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

    await user.click(screen.getByRole('button', { name: 'Account menu for Asha Roy' }));
    await user.click(await screen.findByRole('menuitem', { name: /sign out/i }));
    expect(logout).toHaveBeenCalledOnce();
  });

  it.each([
    ['student', '/account/password'],
    ['teacher', '/teacher/account/password'],
    ['admin', '/admin/account/password'],
  ] as const)('links a %s to the change-password page in their own area', async (role, href) => {
    renderWithAuth(<AppShell area="Area" />, { auth: authedAs({ role }) });
    await userEvent.setup().click(screen.getByRole('button', { name: /account menu/i }));
    expect(await screen.findByRole('menuitem', { name: /change password/i })).toHaveAttribute(
      'href',
      href,
    );
  });
});
