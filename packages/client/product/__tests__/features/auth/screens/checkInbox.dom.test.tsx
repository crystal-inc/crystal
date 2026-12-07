import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckInboxScreen } from '@/features/auth/check-inbox/CheckInboxScreen';
import { createFakeAuthServer } from '../_fakeAuthServer';
import { renderAuthScreen } from '../_renderAuthScreen';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

async function resendFor(email: string, server = createFakeAuthServer()) {
  const { user } = renderAuthScreen(<CheckInboxScreen email={email} />, server);
  expect(screen.getByText(email, { exact: false })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Send again' }));
  return (await screen.findByRole('status')).textContent;
}

describe('CheckInboxScreen', () => {
  it('resends to the displayed pending address and gives an unknown address the same answer', async () => {
    const pending = createFakeAuthServer();
    pending.addAccount('ada@crystal.test', 'correct horse battery', false);
    const known = await resendFor('ada@crystal.test', pending);
    expect(pending.mailbox).toEqual([
      expect.objectContaining({ kind: 'confirm', email: 'ada@crystal.test' }),
    ]);

    cleanup();
    const absent = createFakeAuthServer();
    const unknown = await resendFor('nobody@crystal.test', absent);
    expect(unknown).toBe(known);
    expect(absent.mailbox).toEqual([]);
  });

  it('asks for the address when the page was opened without one', async () => {
    const server = createFakeAuthServer();
    server.addAccount('ada@crystal.test', 'correct horse battery', false);
    const { user } = renderAuthScreen(<CheckInboxScreen />, server);

    await user.type(screen.getByLabelText('Email'), 'ada@crystal.test');
    await user.click(screen.getByRole('button', { name: 'Send again' }));

    await waitFor(() => expect(server.mailbox).toHaveLength(1));
    expect(await screen.findByRole('status')).toBeTruthy();
  });
});
