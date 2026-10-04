import { transferableAbortController } from 'node:util';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { SettingsScreen } from '@/features/settings/SettingsScreen';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import { useAppThemeStore } from '@/shared/stores/theme';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { createFakeProfileServer } from '../profile/_fakeProfileServer';

const server = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeProfileServer> | null,
}));
vi.mock('@/shared/api/orpc', async () => {
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query');
  return {
    orpc: createTanstackQueryUtils({
      profile: {
        get: () => server.current!.client.profile.get(),
        update: (update: never) =>
          server.current!.client.profile.update(update),
      },
    } as never),
  };
});
beforeEach(() => {
  server.current = createFakeProfileServer({
    email: 'test@crystal.local',
    displayName: 'Ada',
    bio: null,
    locale: 'en',
    timezone: null,
    avatarUrl: null,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  useAppThemeStore.getState().setTheme('dark');
});

function RouteSurface() {
  const { route } = useNavigation();
  return route.screen === 'settings' ? (
    <SettingsScreen section={route.section} returnTo={route.returnTo} />
  ) : (
    <>
      <h1>{route.screen}</h1>
      <AccountMenu compact />
    </>
  );
}
function renderSettings(path = '/settings/profile') {
  window.history.replaceState(null, '', path);
  const auth = signedInProductAuth();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <RouterProvider>
      <QueryClientProvider client={queryClient}>
        <AuthServicesProvider session={auth.session} api={auth.api}>
          <RouteSurface />
        </AuthServicesProvider>
      </QueryClientProvider>
    </RouterProvider>,
  );
  return userEvent.setup();
}
describe('Settings navigation and account menu', () => {
  it('opens through the compact account menu and returns to the editor after changing sections', async () => {
    const user = renderSettings('/editor/workspace-1');
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    expect(
      await screen.findByRole('heading', { name: 'Profile' }),
    ).toBeTruthy();
    await user.click(
      within(
        screen.getByRole('navigation', { name: 'Settings navigation' }),
      ).getByRole('button', { name: 'Appearance' }),
    );
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeTruthy();
    expect(window.location.pathname).toBe('/settings/appearance');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(window.location.pathname).toBe('/editor/workspace-1');
    expect(screen.getByRole('heading', { name: 'editor' })).toBeTruthy();
  });
  it('changes appearance immediately and keeps the choice while navigating', async () => {
    const user = renderSettings('/settings/appearance');
    await user.click(screen.getByRole('button', { name: 'Light' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(
      screen
        .getByRole('button', { name: 'Light' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    const nav = screen.getByRole('navigation', { name: 'Settings navigation' });
    await user.click(within(nav).getByRole('button', { name: 'Profile' }));
    await user.click(within(nav).getByRole('button', { name: 'Appearance' }));
    expect(
      screen
        .getByRole('button', { name: 'Light' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(useAppThemeStore.getState().preference).toBe('light');
    const saved = JSON.parse(localStorage.getItem('app-theme')!);
    expect(saved.state.preference).toBe('light');
  });
  it('updates the account identity after saving the name', async () => {
    const user = renderSettings();
    const input = await screen.findByLabelText('Display name');
    await user.clear(input);
    await user.type(input, 'Grace');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Account menu' }).textContent,
    ).toContain('Grace');
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Grace')).toBeTruthy();
    expect(within(menu).getByText('test@crystal.local')).toBeTruthy();
  });
  it('requires explicit shared deletion consent and sends the reviewed scope for email confirmation', async () => {
    vi.stubGlobal('AbortController', function () {
      return transferableAbortController();
    });
    const requests: unknown[] = [];
    vi.stubGlobal('fetch', async (request: Request) => {
      if (request.url.endsWith('/rpc/account/deletion/review'))
        return Response.json({
          teams: [
            {
              tenantId: 'tenant',
              teamId: 'personal-team',
              memberCount: 1,
              canDelete: true,
              requiresTransfer: false,
            },
          ],
          documents: [
            {
              tenantId: 'tenant',
              documentId: 'shared-document',
              scopeDigest: 'a'.repeat(64),
              memberCount: 2,
              canDelete: true,
              requiresTransfer: true,
            },
          ],
        });
      requests.push(JSON.parse(await request.text()));
      return Response.json({ ok: true });
    });
    const user = renderSettings('/settings/account');
    await user.click(
      await screen.findByRole('button', { name: 'Delete account' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete account',
    });
    const submit = within(dialog).getByRole('button', {
      name: 'Send confirmation email',
    });
    expect(submit.hasAttribute('disabled')).toBe(true);
    await user.click(
      await within(dialog).findByRole('checkbox', {
        name: /Delete team personal-team/,
      }),
    );
    expect(submit.hasAttribute('disabled')).toBe(true);
    await user.click(
      within(dialog).getByRole('checkbox', {
        name: /Delete shared document shared-document/,
      }),
    );
    expect(submit.hasAttribute('disabled')).toBe(false);
    await user.click(submit);
    expect(await within(dialog).findByText(/Check your email/)).toBeTruthy();
    expect(requests).toEqual([
      {
        action: 'schedule_deletion',
        teams: [
          { tenantId: 'tenant', teamId: 'personal-team', action: 'delete' },
        ],
        documents: [
          {
            tenantId: 'tenant',
            documentId: 'shared-document',
            scopeDigest: 'a'.repeat(64),
            action: 'delete',
            sharedDeletionConfirmed: true,
          },
        ],
      },
    ]);
  });
  it('returns to the dashboard from a cold settings URL', async () => {
    const user = renderSettings();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(window.location.pathname).toBe('/');
  });
});
