import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { RouterProvider } from '@/navigation/RouterProvider';
import { createFakeProfileServer } from './_fakeProfileServer';

const server = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeProfileServer> | null,
}));

// The one transport seam: the product's oRPC query utilities, built over the in-memory server
// exactly as the real ones are built over the RPC link.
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
    bio: null,
    locale: 'en',
    timezone: null,
    avatarUrl: null,
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function renderProfile() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <RouterProvider>
      <QueryClientProvider client={queryClient}>
        <ProfileScreen />
      </QueryClientProvider>
    </RouterProvider>,
  );
  return userEvent.setup();
}

describe('ProfileScreen', () => {
  it('shows the account the server resolved from the session', async () => {
    renderProfile();

    expect(await screen.findByText('ada@crystal.test')).toBeTruthy();
    expect(
      (screen.getByLabelText('Display name') as HTMLInputElement).value,
    ).toBe('Ada');
    expect((screen.getByLabelText('Locale') as HTMLInputElement).value).toBe(
      'en',
    );
  });

  it('shows the locale the server stored, not the spelling that was typed', async () => {
    const user = renderProfile();
    const locale = await screen.findByLabelText('Locale');

    await user.clear(locale);
    await user.type(locale, 'pl-pl');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(
        (screen.getByLabelText('Locale') as HTMLInputElement).value,
      ).toBe('pl-PL'),
    );
    expect(server.current!.stored().locale).toBe('pl-PL');
  });

  it('saves UTC, and clears an emptied field', async () => {
    server.current = createFakeProfileServer({
      ...server.current!.stored(),
      bio: 'Designer',
    });
    const user = renderProfile();

    await user.type(await screen.findByLabelText('Timezone'), 'UTC');
    await user.clear(screen.getByLabelText('Bio'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(server.current!.stored()).toMatchObject({
      timezone: 'UTC',
      bio: null,
    });
  });

  it('names the field the server refused and keeps what was typed', async () => {
    const user = renderProfile();

    await user.type(await screen.findByLabelText('Timezone'), 'Mars/Olympus');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/timezone/i);
    expect(
      (screen.getByLabelText('Timezone') as HTMLInputElement).value,
    ).toBe('Mars/Olympus');
    expect(server.current!.stored().timezone).toBeNull();
  });
});
