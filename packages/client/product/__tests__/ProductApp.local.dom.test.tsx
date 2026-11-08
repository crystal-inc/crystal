import { transferableAbortController } from 'node:util';
import userEvent from '@testing-library/user-event';
import * as profileQueries from '@/features/profile/queries/useProfile';
import { accountRpc } from './features/onboarding/_existingAccountRpc';
import { useSyncExternalStore } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { ProductApp } from '@/ProductApp';
import { createProductServices } from '@/createProductServices';
import * as platform from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { localLibraryFixture } from './features/workspace-runtime/_library';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import type { ProductComposition } from '@/composition';
import { fakeLocalAgentHost } from './features/agent/local/_fakeLocalAgentHost';
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));
const adapter = axios.defaults.adapter;
beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  axios.defaults.adapter = adapter;
  window.history.replaceState(null, '', '/');
});
function LocalEditor() {
  const doc = useWorkspaceDoc();
  const name = useSyncExternalStore(
    (listener) => doc.subscribePages(listener),
    () => doc.getPages()[0]!.name,
  );
  return (
    <>
      <p>{name}</p>
      <button
        onClick={() => doc.renamePage(doc.getPages()[0]!.id, 'Edited locally')}
      >
        Edit local file
      </button>
    </>
  );
}
it('Free acquires device integrations before rendering a local editor', async () => {
  const lib = localLibraryFixture('library-' + crypto.randomUUID());
  const host = platform.getClientHost();
  const fakeAgent = fakeLocalAgentHost('same-id');
  const unsupported = vi.fn(async () => {
    throw new Error('Unexpected native operation');
  });
  const localAi: platform.LocalAiHost = {
    bindPrincipal: vi.fn(async () => {}),
    deviceId: unsupported,
    publicKey: unsupported,
    signDeviceChallenge: unsupported,
    discover: unsupported,
    execute: () => {
      throw new Error('Unexpected inference');
    },
    acknowledge: unsupported,
    status: unsupported,
    dispose: async () => {},
  };
  const stopDeviceServices = vi.fn(async () => {});
  const startDeviceServices = vi.fn(async () => stopDeviceServices);
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    startDeviceServices,
    localAgent: fakeAgent.host,
    localAi,
  });
  const profile = vi.spyOn(profileQueries, 'useProfileData');
  const productRequests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!new URL(url).pathname.startsWith('/auth/'))
        productRequests.push(url);
      throw new Error('Unexpected network');
    }),
  );
  axios.defaults.adapter = async (config) => {
    productRequests.push(config.url ?? 'axios');
    throw new Error('Unexpected RPC');
  };
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: vi.fn(async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'free' as const,
        revision: '1',
      })),
    },
  };
  const createServices = vi.fn(
    (context: Parameters<ProductComposition['createServices']>[0]) =>
      createProductServices({
        context,
        session: auth.session,
        localLibraryHost: lib.host,
      }),
  );
  const composition: ProductComposition = {
    screens: { editor: LocalEditor },
    auth,
    createServices,
  };
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${lib.ref.origin.libraryId}/workspaces/same-id`,
  );
  render(<ProductApp composition={composition} />);
  await userEvent.click(
    await screen.findByRole('button', { name: 'Edit local file' }),
  );
  await screen.findByText('Edited locally');
  expect(createServices.mock.results[0]?.value.agent).toBeDefined();
  await waitFor(() => expect(fakeAgent.order).toContain('rpc:listModels'));
  fireEvent(window, new Event('focus'));
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(lib.journal.append).toHaveBeenCalled());
  for (const path of [
    '/teams/foreign-team',
    '/invitations#token=proof',
    '/shared-with-me',
  ]) {
    window.history.pushState(null, '', path);
    fireEvent.popState(window);
    await screen.findByText(/requires full access/i);
  }
  window.history.pushState(null, '', '/settings/profile');
  fireEvent.popState(window);
  await screen.findByText('Your files are stored on this device.');
  expect(accountRpc.get).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole('region', { name: 'Analytics privacy' }),
  ).toBeTruthy();
  expect(accountRpc.record).not.toHaveBeenCalled();
  expect(profile).not.toHaveBeenCalled();
  expect(productRequests).toEqual([]);
  expect(unsupported).not.toHaveBeenCalled();
  expect(startDeviceServices).toHaveBeenCalledTimes(1);
  expect(startDeviceServices.mock.invocationCallOrder[0]).toBeLessThan(
    createServices.mock.invocationCallOrder[0]!,
  );
  cleanup();
  await waitFor(() => expect(stopDeviceServices).toHaveBeenCalledTimes(1));
});
it('offers Settings › Agents on Free when this device runs the design agent', async () => {
  const lib = localLibraryFixture('library-' + crypto.randomUUID());
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    localAi: {
      prepareProvider: vi.fn(async () => {}),
      connectProvider: vi.fn(async () => ({
        phase: 'connected' as const,
        method: 'subscription' as const,
        accountLabel: null,
      })),
    } as never,
    localAgent: {
      bindPrincipal: vi.fn(async () => {}),
      fetch: vi.fn(async () => {
        throw new Error('No helper in this test');
      }),
      openDocument: vi.fn(async () => {}),
      pushEditorUpdate: vi.fn(async () => {}),
      syncDocument: vi.fn(async () => new Uint8Array()),
      closeDocument: vi.fn(async () => {}),
      subscribeAgentUpdates: () => () => {},
      handleEditorRequests: () => () => {},
    },
  });
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: vi.fn(async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'free' as const,
        revision: '1',
      })),
    },
  };
  window.history.replaceState(null, '', '/settings/profile');
  render(
    <ProductApp
      composition={{
        screens: { editor: LocalEditor },
        auth,
        createServices: (context) =>
          createProductServices({
            context,
            session: auth.session,
            localLibraryHost: lib.host,
          }),
      }}
    />,
  );
  await screen.findByText('Your files are stored on this device.');
  expect(
    screen.getByRole('region', { name: 'Analytics privacy' }),
  ).toBeTruthy();
  window.history.pushState(null, '', '/settings/agents');
  fireEvent.popState(window);
  expect(window.location.pathname).toBe('/settings/agents');
  const agents = await screen.findByRole('region', { name: 'Agents' });
  expect(
    within(agents).getByText(
      'Agents run on your Mac with your own account. Connect them to use them in Crystal.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/requires full access/i)).toBeNull();
});

it("opens the signed-in account's own library when the address names another account's", async () => {
  // Signing in as another account on this Mac keeps the address of the last
  // account's library. That library is fine — it just is not this account's —
  // so this is never the "could not be opened" recovery screen.
  const lib = localLibraryFixture('own-library');
  const host = platform.getClientHost();
  const open = lib.host.open;
  const opened: (string | undefined)[] = [];
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: {
      ...lib.host,
      open: async (accountId, libraryId) => {
        opened.push(libraryId);
        if (libraryId === 'another-accounts-library')
          throw { code: 'FOREIGN_LIBRARY', outcome: 'not-committed' };
        return open(accountId, libraryId);
      },
    },
  });
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'free' as const,
        revision: '1',
      }),
    },
  };
  window.history.replaceState(
    null,
    '',
    '/local/libraries/another-accounts-library',
  );
  render(
    <ProductApp
      composition={{
        screens: {},
        auth,
        createServices: (context) =>
          createProductServices({
            context,
            session: auth.session,
            localLibraryHost: platform.getClientHost().localLibrary,
          }),
      }}
    />,
  );
  await waitFor(() =>
    expect(opened).toEqual(['another-accounts-library', undefined]),
  );
  await screen.findByRole('navigation', { name: 'Dashboard navigation' });
  expect(screen.queryByText(/couldn't be opened/i)).toBeNull();
  // Home, without the other account's library in the address.
  expect(window.location.pathname).toBe('/');
});

it('offers an unavailable-host path for a local account without native storage', async () => {
  const base = signedInProductAuth();
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: undefined,
  });
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'free' as const,
        revision: '1',
      }),
    },
  };
  render(
    <ProductApp
      composition={{
        screens: {},
        auth,
        createServices: (context) =>
          createProductServices({ context, session: auth.session }),
      }}
    />,
  );
  await screen.findByText(/local files require the macOS app/i);
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
});

it('retires full services on a downgrade while preserving the open native file', async () => {
  const lib = localLibraryFixture('library-' + crypto.randomUUID());
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
  });
  const base = signedInProductAuth();
  let edition: 'pro' | 'free' = 'pro';
  let revision = '1';
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition,
        revision,
      }),
    },
  };
  const created: ReturnType<typeof createProductServices>[] = [];
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${lib.ref.origin.libraryId}/workspaces/same-id`,
  );
  render(
    <ProductApp
      composition={{
        screens: { editor: LocalEditor },
        auth,
        createServices: (context) => {
          const services = createProductServices({
            context,
            session: auth.session,
            localLibraryHost: lib.host,
          });
          created.push(services);
          return services;
        },
      }}
    />,
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Edit local file' }),
  );
  await screen.findByText('Edited locally');
  const before = created[0]!;
  expect(before.agent).toBeDefined();
  edition = 'free';
  revision = '2';
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(created).toHaveLength(2));
  await screen.findByRole('button', { name: 'Edit local file' });
  expect(created[1]!.agent).toBeUndefined();
  await expect(before.agent!.listModels()).rejects.toMatchObject({
    code: 'PRODUCT_ACCESS_REQUIRED',
  });
  await screen.findByText('Edited locally');
});
