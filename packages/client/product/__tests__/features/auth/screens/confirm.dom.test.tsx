import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfirmScreen } from '@/features/auth/confirm/ConfirmScreen';
import { BASE_URL, createFakeAuthServer } from '../_fakeAuthServer';
import { currentRoute, renderAuthScreen } from '../_renderAuthScreen';

const PASSWORD = 'correct horse battery';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/** A registered, unconfirmed account and the link the server mailed it. */
async function registered() {
  const server = createFakeAuthServer();
  await server.fetch(`${BASE_URL}/auth/password/register`, {
    method: 'POST',
    body: JSON.stringify({ email: 'ada@crystal.test', displayName: 'Ada' }),
  });
  const token = server.mailbox[0]!.token;
  server.received.length = 0;
  return { server, token };
}

describe('ConfirmScreen', () => {
  it('spends nothing just by being opened, so a mail scanner following the link cannot use it up', async () => {
    const { server, token } = await registered();
    renderAuthScreen(<ConfirmScreen token={token} />, server);

    // Let every mount-time effect and request settle before looking.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      server.received.filter((request) => request.startsWith('POST ')),
    ).toEqual([]);
    expect(server.passwordOf('ada@crystal.test')).toBeNull();
  });

  it('sets the password and signs the reader in', async () => {
    const { server, token } = await registered();
    const { user, session } = renderAuthScreen(
      <ConfirmScreen token={token} />,
      server,
    );

    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.type(screen.getByLabelText('Repeat password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    await waitFor(() =>
      expect(session.getSnapshot().status).toBe('authenticated'),
    );
    expect(server.passwordOf('ada@crystal.test')).toBe(PASSWORD);
  });

  it('refuses two different passwords without asking the server', async () => {
    const { server, token } = await registered();
    const { user } = renderAuthScreen(<ConfirmScreen token={token} />, server);

    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.type(screen.getByLabelText('Repeat password'), `${PASSWORD}!`);
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /do not match/i,
    );
    expect(server.passwordOf('ada@crystal.test')).toBeNull();
  });

  it('says a spent link is spent and leads to a new one', async () => {
    const { server, token } = await registered();
    await server.fetch(`${BASE_URL}/auth/password/confirm`, {
      method: 'POST',
      body: JSON.stringify({ token, password: PASSWORD }),
    });
    const { user, session } = renderAuthScreen(
      <ConfirmScreen token={token} />,
      server,
    );

    await user.type(screen.getByLabelText('Password'), 'another good password');
    await user.type(
      screen.getByLabelText('Repeat password'),
      'another good password',
    );
    await user.click(screen.getByRole('button', { name: 'Set password' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /expired or was already used/,
    );
    expect(session.getSnapshot().status).not.toBe('authenticated');
    await user.click(screen.getByRole('button', { name: 'Send a new link' }));
    expect(currentRoute()).toEqual({ screen: 'check-inbox' });
  });

  it('says a link without a token is incomplete instead of sending it', () => {
    renderAuthScreen(<ConfirmScreen token={null} />);

    expect(screen.getByRole('alert').textContent).toMatch(/incomplete/i);
    expect(screen.queryByRole('button', { name: 'Set password' })).toBeNull();
  });
});
