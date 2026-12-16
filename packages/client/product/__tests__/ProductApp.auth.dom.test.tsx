import { createTestProductComposition } from '@test/features/product-access/_testProductComposition';
import { accountRpc } from './features/onboarding/_existingAccountRpc';
import {
  EMPTY_ONBOARDING_ANSWERS,
  type OnboardingStep,
} from '@repo/api-contracts';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import { formatShortcutKeys, isApplePlatform } from '@/shared/utils/keyboard';
import { createFakeProfileServer } from './features/profile/_fakeProfileServer';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';
import {
  BASE_URL,
  createFakeAuthServer,
  type FakeAuthServer,
} from './features/auth/_fakeAuthServer';

/**
 * The auth boundary as the product composes it: the real `ProductApp`, a real browser session
 * and the real password API, over a fake server at the `fetch` boundary. Only the editor canvas
 * is substituted. It needs WASM and a GL surface, and it is not what decides who gets in.
 */
vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: ({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  ),
}));

vi.mock('@repo/ui-kit/feedback/Toaster', () => ({ Toaster: () => null }));

const profileRpc = vi.hoisted(
  (): {
    get?: ReturnType<
      typeof createFakeProfileServer
    >['client']['profile']['get'];
  } => ({}),
);

vi.mock('@/shared/api/orpc', async () => {
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query');
  const { apiClient } = await import('@/shared/api/client');
  const client = new Proxy(apiClient, {
    get(target, property) {
      const getProfile = profileRpc.get;
      if (property !== 'profile' || !getProfile)
        return Reflect.get(target, property);
      return new Proxy(target.profile, {
        get(profile, procedure) {
          return procedure === 'get'
            ? getProfile
            : Reflect.get(profile, procedure);
        },
      });
    },
  });
  return { orpc: createTanstackQueryUtils(client) };
});

const EMAIL = 'ada@crystal.test';
const PASSWORD = 'correct horse battery';

async function signedInServer(): Promise<FakeAuthServer> {
  const server = createFakeAuthServer();
  server.addAccount(EMAIL, PASSWORD);
  await server.fetch(`${BASE_URL}/auth/password/sign-in`, {
    method: 'POST',
    credentials: 'include',
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  return server;
}

function renderProduct(path: string, server: FakeAuthServer) {
  window.history.replaceState(null, '', path);
  profileRpc.get = createFakeProfileServer({
    email: EMAIL,
    displayName: null,
    bio: null,
    locale: 'en',
    timezone: null,
    avatarUrl: null,
  }).client.profile.get;
  const { catalog } = createFakeWorkspaceCatalog();
  const local = createTestProductServices();
  render(
    <ProductApp
      composition={createTestProductComposition({
        screens: {},
        services: {
          auth: {
            session: createBrowserAuthSession({
              baseUrl: BASE_URL,
              fetch: server.fetch,
            }),
            api: createPasswordAuthApi({
              baseUrl: BASE_URL,
              fetch: server.fetch,
            }),
          },
          agent: local.agent,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: local.workspacePreview,
        },
      })}
    />,
  );
  return { user: userEvent.setup() };
}

afterEach(() => {
  cleanup();
  profileRpc.get = undefined;
  window.history.replaceState(null, '', '/');
});

describe('ProductApp behind the auth boundary', () => {
  it('shows the new account questionnaire before product, with discovery second and usage data last, and opens product after completion', async () => {
    const pending = (currentStep: OnboardingStep, revision: number) => ({
      status: 'pending' as const,
      version: 1,
      revision,
      currentStep,
      answers: { ...EMPTY_ONBOARDING_ANSWERS },
    });
    accountRpc.get.mockResolvedValueOnce(pending('role', 0));
    accountRpc.complete.mockResolvedValueOnce({
      status: 'completed',
      version: 1,
      revision: 1,
      completedAt: '2026-10-01T12:00:00.000Z',
      answers: { ...EMPTY_ONBOARDING_ANSWERS },
    });
    const { user } = renderProduct('/', await signedInServer());
    await screen.findByRole('heading', {
      name: 'What do you design most days?',
    });
    expect(screen.queryByRole('region', { name: 'Recents' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await screen.findByRole('heading', { name: 'How did you find Crystal?' });
    expect(screen.queryByRole('region', { name: 'Recents' })).toBeNull();
    expect(accountRpc.complete).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Skip' }));
    // The usage-data question is the last step (#653): product opens after it.
    await screen.findByRole('heading', { name: 'Build Crystal with us' });
    expect(screen.queryByRole('region', { name: 'Recents' })).toBeNull();
    expect(accountRpc.complete).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(await screen.findByRole('region', { name: 'Recents' })).toBeTruthy();
    expect(accountRpc.complete).toHaveBeenCalledTimes(1);
    expect(accountRpc.complete).toHaveBeenCalledWith({
      version: 1,
      answers: EMPTY_ONBOARDING_ANSWERS,
    });
  });

  it('draws sign-in, in the full composition, for a product address without a session', async () => {
    renderProduct('/editor/workspace-1', createFakeAuthServer());

    expect(
      await screen.findByRole('heading', { name: 'Log in to Crystal' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'Editor workspace-1' }),
    ).toBeNull();
    // A switch, not a redirect: the address the visitor asked for is still the address.
    expect(window.location.pathname).toBe('/editor/workspace-1');
  });

  it('draws the auth screen the address names', async () => {
    renderProduct('/auth/sign-up', createFakeAuthServer());

    expect(
      await screen.findByRole('heading', {
        name: 'Create your account',
      }),
    ).toBeTruthy();
  });

  it('has no auth screens for a signed-in account: the dashboard is drawn in their place', async () => {
    renderProduct('/auth/sign-in', await signedInServer());

    expect(await screen.findByRole('region', { name: 'Recents' })).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: 'Log in to Crystal' }),
    ).toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('opens settings from the account menu', async () => {
    const { user } = renderProduct('/', await signedInServer());

    await user.click(
      await screen.findByRole('button', { name: 'Account menu' }),
    );
    const settings = await screen.findByRole('menuitem', { name: 'Settings' });
    expect(
      within(settings).getByText(formatShortcutKeys(['ctrl']), {
        selector: 'kbd',
      }),
    ).toBeTruthy();
    expect(within(settings).getByText(',', { selector: 'kbd' })).toBeTruthy();
    await user.click(settings);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Settings' }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe('/settings/profile');
  });

  it.each(['/', '/projects/project-1'])(
    'opens settings with the app shortcut from %s and preserves the return route',
    async (path) => {
      const { user } = renderProduct(path, await signedInServer());
      await screen.findByRole('button', { name: 'Account menu' });
      const keys = {
        key: ',',
        code: 'Comma',
        metaKey: isApplePlatform,
        ctrlKey: !isApplePlatform,
      };

      fireEvent.keyDown(window, { ...keys, shiftKey: true });
      expect(window.location.pathname).toBe(path);
      fireEvent.keyDown(window, { ...keys, isComposing: true });
      expect(window.location.pathname).toBe(path);
      fireEvent.keyDown(window, keys);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Settings' }),
      ).toBeTruthy();
      expect(window.location.pathname).toBe('/settings/profile');

      const historyLength = window.history.length;
      fireEvent.keyDown(window, { ...keys, repeat: true });
      fireEvent.keyDown(window, keys);
      expect(window.history.length).toBe(historyLength);
      await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
      expect(window.location.pathname).toBe(path);
    },
  );

  it('does not register the settings shortcut on the sign-in screen', async () => {
    renderProduct('/auth/sign-in', createFakeAuthServer());
    await screen.findByRole('heading', { name: 'Log in to Crystal' });
    fireEvent.keyDown(window, {
      key: ',',
      metaKey: isApplePlatform,
      ctrlKey: !isApplePlatform,
    });
    expect(window.location.pathname).toBe('/auth/sign-in');
  });

  it('signs out from the account menu by switching to sign-in, with no navigation', async () => {
    const server = await signedInServer();
    const { user } = renderProduct('/', server);
    const sidebar = await screen.findByRole('navigation', {
      name: 'Dashboard navigation',
    });
    expect(within(sidebar).getByText(EMAIL)).toBeTruthy();
    const historyLength = window.history.length;

    await user.click(
      within(sidebar).getByRole('button', { name: 'Account menu' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { name: 'Log in to Crystal' }),
    ).toBeTruthy();
    await waitFor(() => expect(server.isSignedIn()).toBe(false));
    expect(window.history.length).toBe(historyLength);
    expect(window.location.pathname).toBe('/');
  });
});
