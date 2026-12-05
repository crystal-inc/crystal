import { FullProductAccess } from '@test/features/product-access/_fullProductAccess';
import { transferableAbortController } from 'node:util';
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
} from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { SettingsBar, SettingsPage } from '@/features/settings/SettingsPage';
import { TrayWindow } from '@/shared/app-shell/layouts/TrayWindow';
import { ApiProvider } from '@/shared/api/ApiProvider';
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
  focusManager.setFocused(undefined);
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  useAppThemeStore.getState().setTheme('dark');
});

function RouteSurface() {
  const { route } = useNavigation();
  return route.screen === 'settings' ? (
    // The app draws Settings in the dashboard's window; its account row is what Settings needs.
    <TrayWindow label='Settings' sidebar={<AccountMenu appearance='sidebar' />}>
      <SettingsBar returnTo={route.returnTo} />
      <SettingsPage section={route.section} />
    </TrayWindow>
  ) : (
    <>
      <h1>{route.screen}</h1>
      <AccountMenu compact />
    </>
  );
}
function renderSettings(
  path = '/settings/profile',
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
) {
  window.history.replaceState(null, '', path);
  const auth = signedInProductAuth();
  render(
    <FullProductAccess>
      <RouterProvider>
        <QueryClientProvider client={queryClient}>
          <AuthServicesProvider session={auth.session} api={auth.api}>
            <RouteSurface />
          </AuthServicesProvider>
        </QueryClientProvider>
      </RouterProvider>
    </FullProductAccess>,
  );
  return userEvent.setup();
}
describe('Settings navigation and account menu', () => {
  it('opens through the compact account menu as one page and returns to the editor', async () => {
    const user = renderSettings('/editor/workspace-1');
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Settings' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeTruthy();
    // One page: every section stands under the others, with no navigation of its own.
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Profile' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Appearance' }),
    ).toBeTruthy();
    // Privacy follows Appearance.
    const appearance = screen.getByRole('heading', { level: 2, name: 'Appearance' });
    const privacy = screen.getByRole('heading', { level: 2, name: 'Privacy' });
    expect(
      appearance.compareDocumentPosition(privacy) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByRole('navigation', { name: 'Settings navigation' }),
    ).toBeNull();
    const agents = screen.getByRole('region', { name: 'Agents' });
    expect(
      within(agents).getByRole('heading', {
        name: 'Agents are available on desktop',
      }),
    ).toBeTruthy();
    expect(within(agents).queryByRole('button')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
    expect(window.location.pathname).toBe('/editor/workspace-1');
    expect(screen.getByRole('heading', { name: 'editor' })).toBeTruthy();
  });
  it('changes appearance immediately with the appearance switch', async () => {
    const user = renderSettings('/settings/appearance');
    const light = screen.getByRole('radio', { name: 'Light appearance' });
    await user.click(light);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(light.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('radio', { name: 'Dark appearance' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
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
    const user = renderSettings('/settings/profile');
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
  it('requests a confirmed email change through the current session without changing the displayed address early', async () => {
    vi.stubGlobal('AbortController', function () {
      return transferableAbortController();
    });
    const requests: Request[] = [];
    let finish!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    vi.stubGlobal('fetch', async (request: Request) => {
      requests.push(request);
      return response;
    });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = renderSettings('/settings/profile', queryClient);
    await user.click(
      await screen.findByRole('button', { name: 'Change email' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Change email' });
    expect(within(dialog).getByText('test@crystal.local')).toBeTruthy();
    await user.type(
      within(dialog).getByLabelText('New email'),
      'new@example.com',
    );
    await user.type(
      within(dialog).getByLabelText('Current password'),
      'password-secret',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Send confirmation email' }),
    );
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(
      within(dialog).getByLabelText('Current password').getAttribute('value'),
    ).toBe('');
    expect(
      within(dialog)
        .getByRole('button', { name: 'Sending…' })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(requests[0]!.headers.get('x-crystal-csrf')).toBe('test-csrf-proof');
    expect(requests[0]!.credentials).toBe('include');
    expect(JSON.parse(await requests[0]!.text())).toEqual({
      newEmail: 'new@example.com',
      password: 'password-secret',
    });
    expect(
      queryClient.getMutationCache().getAll()[0]!.state.variables,
    ).toBeUndefined();
    finish(Response.json({ ok: true }));
    expect(
      await within(dialog).findByText(/Check your new email/),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('test@crystal.local')).toBeTruthy();
    queryClient.clear();
  });
  it('keeps email-change failures local and requires entering the password again', async () => {
    vi.stubGlobal('AbortController', function () {
      return transferableAbortController();
    });
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'AUTH_REAUTH_REQUIRED' }, { status: 403 }),
    );
    const user = renderSettings('/settings/profile');
    await user.click(
      await screen.findByRole('button', { name: 'Change email' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Change email' });
    await user.type(
      within(dialog).getByLabelText('New email'),
      'new@example.com',
    );
    await user.type(within(dialog).getByLabelText('Current password'), 'wrong');
    await user.click(
      within(dialog).getByRole('button', { name: 'Send confirmation email' }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      'Check your current password and try again.',
    );
    expect(
      within(dialog).getByLabelText('Current password').getAttribute('value'),
    ).toBe('');
    expect(
      within(dialog)
        .getByRole('button', { name: 'Send confirmation email' })
        .hasAttribute('disabled'),
    ).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
  });
  it('refreshes the confirmed email on window focus while Crystal remains visible and the cache is fresh', async () => {
    window.history.replaceState(null, '', '/settings/profile');
    const auth = signedInProductAuth();
    render(
      <FullProductAccess>
        <RouterProvider>
          <ApiProvider>
            <AuthServicesProvider session={auth.session} api={auth.api}>
              <RouteSurface />
            </AuthServicesProvider>
          </ApiProvider>
        </RouterProvider>
      </FullProductAccess>,
    );
    expect(await screen.findByText('test@crystal.local')).toBeTruthy();
    expect(document.visibilityState).toBe('visible');
    server.current = createFakeProfileServer({
      ...server.current!.stored(),
      email: 'confirmed@example.com',
    });
    act(() => window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('confirmed@example.com')).toBeTruthy();
  });
  it('returns to the dashboard from a cold settings URL', async () => {
    const user = renderSettings();
    await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
    expect(window.location.pathname).toBe('/');
  });
});
