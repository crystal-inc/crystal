import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsBar, SettingsPage } from '@/features/settings/SettingsPage';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import { TrayWindow } from '@/shared/app-shell/layouts/TrayWindow';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import {
  getClientHost,
  type AppUpdatePreferences,
  type AppUpdatesHost,
} from '@/platform';
import { FULL_PRODUCT_CONTEXT } from '../product-access/_fullProductAccess';
import { signedInProductAuth } from '../auth/_testProductRuntime';

// Profile service availability must not gate the separate privacy controls.
vi.mock('@/features/profile/queries/useProfile', () => ({
  useProfile: () => ({
    profile: undefined,
    isLoading: false,
    error: new Error('Profile unavailable'),
    isSaving: false,
    refetch: vi.fn(),
  }),
  useProfileData: () => ({
    data: undefined,
    isLoading: false,
    error: new Error('Profile unavailable'),
    refetch: vi.fn(),
  }),
}));

const previousUpdates = getClientHost().appUpdates;
const previousLocalAi = getClientHost().localAi;
afterEach(() => {
  cleanup();
  getClientHost().localAi = previousLocalAi;
  getClientHost().appUpdates = previousUpdates;
  window.history.replaceState(null, '', '/');
});

function ProfileSettingsSurface() {
  const { route } = useNavigation();
  if (route.screen !== 'settings' || route.section !== 'profile') {
    throw new Error('Expected the Profile settings route');
  }
  return (
    <TrayWindow label='Settings' sidebar={null} bar={<SettingsBar />}>
      <SettingsPage section={route.section} />
    </TrayWindow>
  );
}

const identities: readonly ProductRuntimeContext[] = [
  { kind: 'local-library', accountId: 'test-user', libraryId: 'local' },
  {
    kind: 'online',
    access: {
      schemaVersion: 1,
      userId: 'test-user',
      edition: 'pro',
      revision: '1',
    },
  },
];

function renderProfileSettings(identity: ProductRuntimeContext) {
  window.history.replaceState(null, '', '/settings/profile');
  const auth = signedInProductAuth();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthServicesProvider session={auth.session} api={auth.api}>
        <ProductAccessProvider value={identity}>
          <RouterProvider>
            <ProfileSettingsSurface />
          </RouterProvider>
        </ProductAccessProvider>
      </AuthServicesProvider>
    </QueryClientProvider>,
  );
}

it('places External MCP agents between Integrated agents and Your MCP servers', async () => {
  getClientHost().localAi = {
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'public-key',
    signDeviceChallenge: async () => 'signature',
    discover: async () => ({ models: [], diagnostics: [] }),
    execute: async function* () {},
    acknowledge: async () => undefined,
    status: async () => null,
    dispose: async () => undefined,
    prepareProvider: async (_provider, report) => report({ phase: 'ready' }),
    connectProvider: async () => ({ phase: 'cancelled' }),
    userMcpServers: async () => ({
      servers: [
        {
          id: 'mcp-1',
          name: 'Local server',
          transport: 'command',
          state: 'ready',
        },
      ],
    }),
  };
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  const agents = within(screen.getByRole('region', { name: 'Agents' }));
  await agents.findByRole('region', { name: 'Your MCP servers' });
  expect(
    agents
      .getAllByRole('region')
      .map((region) => region.firstElementChild?.textContent),
  ).toEqual(['Integrated agents', 'External MCP agents', 'Your MCP servers']);
});

it.each(identities)(
  'keeps default-off privacy controls under Appearance on the Profile settings route for $kind even when cloud profile is unavailable',
  (identity) => {
    renderProfileSettings(identity);
    const settings = within(screen.getByRole('main', { name: 'Settings' }));
    const appearance = settings.getByRole('region', { name: 'Appearance' });
    const privacy = settings.getByRole('region', { name: 'Analytics privacy' });
    expect(
      appearance.compareDocumentPosition(privacy) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Privacy stands directly under Appearance (4849a546a), in no section of its own.
    expect(privacy.closest('[data-settings-section]')).toBeNull();
    const share = within(privacy).getByRole('switch', {
      name: 'Share usage data',
    });
    expect(share.getAttribute('aria-checked')).toBe('false');
    expect(share).toHaveProperty('disabled', true);
    expect(
      within(privacy).getByRole('button', { name: 'Delete data' }),
    ).toBeTruthy();
  },
);

const nightly: AppUpdatePreferences = {
  channel: 'nightly',
  version: '1.0.20-nightly.20270102.1',
  waitingForStable: false,
};

function updateHost(initial: AppUpdatePreferences | null) {
  let publish!: (state: AppUpdatePreferences) => void;
  const unsubscribe = vi.fn();
  const updates = {
    subscribeReady: vi.fn(),
    restart: vi.fn(),
    subscribePreferences: async (listener) => {
      publish = listener;
      if (initial) listener(initial);
      return unsubscribe;
    },
    setChannel: vi.fn<AppUpdatesHost['setChannel']>(),
  } satisfies AppUpdatesHost;
  getClientHost().appUpdates = updates;
  return {
    ...updates,
    unsubscribe,
    publish: (state: AppUpdatePreferences) => act(() => publish(state)),
  };
}

it('hides update settings on hosts without channel selection', () => {
  updateHost(null);
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  expect(screen.queryByRole('region', { name: 'Updates' })).toBeNull();
});

it('shows the running Stable version after selecting Nightly until the shell changes it', async () => {
  const stable = { ...nightly, channel: 'stable', version: '1.0.20' } as const;
  const { setChannel, publish, unsubscribe } = updateHost(stable);
  setChannel.mockResolvedValue({ ...stable, channel: 'nightly' });
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  const controls = within(
    await screen.findByRole('group', { name: 'Update channel' }),
  );
  expect(
    controls.getByRole('button', { name: 'Stable', pressed: true }),
  ).toBeTruthy();
  const description =
    'Join our beta testers on Nightly and try new features before they reach Stable.';
  expect(screen.getByText(description)).toBeTruthy();
  fireEvent.click(controls.getByRole('button', { name: 'Nightly' }));
  expect(setChannel).toHaveBeenCalledExactlyOnceWith('nightly');
  await controls.findByRole('button', { name: 'Nightly', pressed: true });
  expect(screen.getByText('1.0.20')).toBeTruthy();
  expect(screen.getByText(description)).toBeTruthy();
  publish(nightly);
  expect(screen.getByText(nightly.version)).toBeTruthy();
  cleanup();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('keeps a newer compatibility result and lets a local user cancel the wait for Stable', async () => {
  const { setChannel, publish } = updateHost(nightly);
  const stable = { ...nightly, channel: 'stable' } as const;
  let confirm!: (value: AppUpdatePreferences) => void;
  const pending = new Promise<AppUpdatePreferences>((resolve) => {
    confirm = resolve;
  });
  setChannel.mockReturnValueOnce(pending).mockResolvedValueOnce(nightly);
  renderProfileSettings(identities[0]);
  const controls = within(
    await screen.findByRole('group', { name: 'Update channel' }),
  );
  fireEvent.click(controls.getByRole('button', { name: 'Stable' }));
  expect(controls.getByRole('button', { name: 'Nightly' })).toHaveProperty(
    'disabled',
    true,
  );
  publish({ ...stable, waitingForStable: true });
  await act(async () => confirm(stable));
  expect(
    screen.getByText(/Stable can’t open your Nightly data yet/),
  ).toBeTruthy();
  expect(screen.getByText(nightly.version)).toBeTruthy();
  fireEvent.click(controls.getByRole('button', { name: 'Nightly' }));
  await controls.findByRole('button', { name: 'Nightly', pressed: true });
  expect(setChannel.mock.calls).toEqual([['stable'], ['nightly']]);
  expect(screen.queryByText(/Stable can’t open/)).toBeNull();
});

it('keeps the previous channel and allows retry when the native write fails', async () => {
  const { setChannel } = updateHost(nightly);
  setChannel
    .mockRejectedValueOnce(new Error('disk full'))
    .mockResolvedValueOnce({ ...nightly, channel: 'stable' });
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  const controls = within(
    await screen.findByRole('group', { name: 'Update channel' }),
  );
  const stable = controls.getByRole('button', { name: 'Stable' });
  fireEvent.click(stable);
  await screen.findByText('Couldn’t change the update channel. Try again.');
  expect(
    controls.getByRole('button', { name: 'Nightly', pressed: true }),
  ).toBeTruthy();
  fireEvent.click(stable);
  await controls.findByRole('button', { name: 'Stable', pressed: true });
  expect(screen.queryByText(/Couldn’t change the update channel/)).toBeNull();
});

it('offers a way to recover when loading the update preferences fails', async () => {
  const host = updateHost(null);
  getClientHost().appUpdates = {
    ...host,
    subscribePreferences: async () => {
      throw new Error('bridge unavailable');
    },
  };
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  expect(
    await screen.findByText(
      'Couldn’t load update settings. Reopen Settings to try again.',
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'Update channel' })).toBeNull();
  cleanup();
  updateHost(nightly);
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  expect(await screen.findByText(nightly.version)).toBeTruthy();
  expect(screen.queryByText(/Couldn’t load update settings/)).toBeNull();
});

it('retires a late subscription when Settings closes before native initialization', async () => {
  const host = updateHost(null);
  let resolve!: (stop: () => void) => void;
  const subscription = new Promise<() => void>((finish) => {
    resolve = finish;
  });
  let publish!: (preferences: AppUpdatePreferences) => void;
  getClientHost().appUpdates = {
    ...host,
    subscribePreferences: (listener) => {
      publish = listener;
      return subscription;
    },
  };
  renderProfileSettings(FULL_PRODUCT_CONTEXT);
  cleanup();
  await act(async () => {
    publish(nightly);
    resolve(host.unsubscribe);
  });
  expect(host.unsubscribe).toHaveBeenCalledOnce();
});
