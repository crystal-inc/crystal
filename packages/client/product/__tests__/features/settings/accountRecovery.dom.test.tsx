import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountRecoveryDialog } from '@/features/auth/account-deletion/AccountRecoveryDialog';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('requests a fresh mailbox proof without signing in or revealing account existence', async () => {
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: URL, options: RequestInit) => {
    sent.push(JSON.parse(String(options.body)));
    expect(options.credentials).toBe('omit');
    return Response.json({ ok: true });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountRecoveryDialog onClose={() => {}} />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), 'ada@example.test');
  await user.click(screen.getByRole('button', { name: 'Send recovery link' }));
  expect(
    await screen.findByText(/If this account is still in its recovery period/),
  ).toBeTruthy();
  expect(sent).toEqual([
    { email: 'ada@example.test', action: 'restore_account' },
  ]);
});
