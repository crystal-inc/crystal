import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ResetPasswordScreen } from '@/features/auth/reset-password/ResetPasswordScreen';
import { BASE_URL, createFakeAuthServer } from '../_fakeAuthServer';
import { currentRoute, renderAuthScreen } from '../_renderAuthScreen';

const NEW_PASSWORD = 'a brand new passphrase';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

async function resetRequested() {
  const server = createFakeAuthServer();
  server.addAccount('ada@crystal.test', 'correct horse battery');
  await server.fetch(`${BASE_URL}/auth/password/forgot`, {
    method: 'POST',
    body: JSON.stringify({ email: 'ada@crystal.test' }),
  });
  return { server, token: server.mailbox[0]!.token };
}

describe('ResetPasswordScreen', () => {
  it('changes the password and sends the visitor to sign in with it', async () => {
    const { server, token } = await resetRequested();
    const { user } = renderAuthScreen(
      <ResetPasswordScreen token={token} />,
      server,
    );

    await user.type(screen.getByLabelText('New password'), NEW_PASSWORD);
    await user.type(screen.getByLabelText('Repeat new password'), NEW_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    await waitFor(() =>
      expect(currentRoute()).toEqual({
        screen: 'sign-in',
        notice: 'password-changed',
      }),
    );
    expect(server.passwordOf('ada@crystal.test')).toBe(NEW_PASSWORD);
  });

  it('says a spent link is spent and leads to a new one', async () => {
    const { server, token } = await resetRequested();
    await server.fetch(`${BASE_URL}/auth/password/reset`, {
      method: 'POST',
      body: JSON.stringify({ token, newPassword: NEW_PASSWORD }),
    });
    const { user } = renderAuthScreen(
      <ResetPasswordScreen token={token} />,
      server,
    );

    await user.type(
      screen.getByLabelText('New password'),
      'yet another passphrase',
    );
    await user.type(
      screen.getByLabelText('Repeat new password'),
      'yet another passphrase',
    );
    await user.click(screen.getByRole('button', { name: 'Reset password' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /expired or was already used/,
    );
    await user.click(
      screen.getByRole('button', { name: 'Request a new link' }),
    );
    expect(currentRoute()).toEqual({ screen: 'forgot-password' });
  });

  it('says a link without a token is incomplete instead of sending it', () => {
    renderAuthScreen(<ResetPasswordScreen token={null} />);

    expect(screen.getByRole('alert').textContent).toMatch(/incomplete/i);
    expect(screen.queryByRole('button', { name: 'Reset password' })).toBeNull();
  });
});
