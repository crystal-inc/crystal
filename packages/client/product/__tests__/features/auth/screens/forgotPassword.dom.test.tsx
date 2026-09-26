import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ForgotPasswordScreen } from '@/features/auth/forgot-password/ForgotPasswordScreen';
import { createFakeAuthServer } from '../_fakeAuthServer';
import { renderAuthScreen } from '../_renderAuthScreen';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

async function requestReset(email: string, server = createFakeAuthServer()) {
  const { user } = renderAuthScreen(<ForgotPasswordScreen />, server);
  await user.type(screen.getByLabelText('Email'), email);
  await user.click(screen.getByRole('button', { name: 'Send reset link' }));
  return (await screen.findByRole('status')).textContent;
}

describe('ForgotPasswordScreen', () => {
  it('mails a reset link to a known account', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');

    await requestReset('ada@crystal.test', server);

    expect(server.mailbox).toEqual([
      expect.objectContaining({ kind: 'reset', email: 'ada@crystal.test' }),
    ]);
  });

  it('answers an unknown address exactly as it answers a known one', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery');
    const known = await requestReset('ada@crystal.test', server);
    cleanup();
    const unknownServer = createFakeAuthServer();
    const unknown = await requestReset('nobody@crystal.test', unknownServer);

    expect(unknown).toBe(known);
    expect(unknownServer.mailbox).toEqual([]);
  });
});
