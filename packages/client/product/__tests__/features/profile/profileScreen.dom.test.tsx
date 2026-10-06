import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { createFakeProfileServer } from './_fakeProfileServer';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { signedInProductAuth } from '../auth/_testProductRuntime';

const server = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeProfileServer> | null,
}));
vi.mock('@/shared/api/orpc', async () => {
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query');
  const client = {
    profile: {
      get: () => server.current!.client.profile.get(),
      update: (update: never) => server.current!.client.profile.update(update),
    },
  };
  return { orpc: createTanstackQueryUtils(client as never) };
});
beforeEach(() => {
  server.current = createFakeProfileServer({
    email: 'ada@crystal.test',
    displayName: 'Ada',
    bio: 'Designer',
    locale: 'pl-PL',
    timezone: 'Europe/Warsaw',
    avatarUrl: null,
  });
});
afterEach(cleanup);

function renderProfile(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  render(
    <QueryClientProvider client={queryClient}>
      <AuthServicesProvider {...signedInProductAuth()}>
        <ProfileScreen />
      </AuthServicesProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
describe('Profile settings', () => {
  it('offers photo changes and preserves the name draft when the profile refreshes', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = renderProfile(queryClient);
    const name = await screen.findByLabelText('Display name');
    await user.clear(name);
    await user.type(name, 'Unsaved name');
    expect(
      (
        screen.getByRole('button', {
          name: 'Change photo',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    await server.current!.client.profile.update({ bio: 'New biography' });
    await queryClient.invalidateQueries();
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Display name') as HTMLInputElement).value,
      ).toBe('Unsaved name'),
    );
  });
  it('saves only the name and preserves fields outside these settings', async () => {
    const user = renderProfile();
    const name = await screen.findByLabelText('Display name');
    await user.clear(name);
    await user.type(name, 'Ada Lovelace');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(server.current!.stored()).toMatchObject({
      displayName: 'Ada Lovelace',
      bio: 'Designer',
      locale: 'pl-PL',
      timezone: 'Europe/Warsaw',
    });
  });
  it('clears an emptied name', async () => {
    const user = renderProfile();
    await user.clear(await screen.findByLabelText('Display name'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(server.current!.stored().displayName).toBeNull(),
    );
  });
  it('keeps the draft when saving fails and allows a retry', async () => {
    const update = vi
      .spyOn(server.current!.client.profile, 'update')
      .mockRejectedValueOnce(new Error('offline'));
    const user = renderProfile();
    const name = await screen.findByLabelText('Display name');
    await user.clear(name);
    await user.type(name, 'Grace');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(
      (screen.getByLabelText('Display name') as HTMLInputElement).value,
    ).toBe('Grace');
    expect(server.current!.stored().displayName).toBe('Ada');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(update).toHaveBeenCalledTimes(2);
    expect(server.current!.stored().displayName).toBe('Grace');
  });
  it('does not offer save when the name has not changed', async () => {
    renderProfile();
    await screen.findByLabelText('Display name');
    expect(
      (
        screen.getByRole('button', {
          name: 'Save changes',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});
