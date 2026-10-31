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
import { afterEach, expect, it, vi } from 'vitest';
import axios from 'axios';
import { ProductApp } from '@/ProductApp';
import { createProductServices } from '@/createProductServices';
import * as platform from '@/platform';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { localLibraryFixture } from './features/workspace-runtime/_library';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import type { ProductComposition } from '@/composition';
vi.mock('@/features/workspace-preview/generation/previewRenderer', () => ({
  createWorkspacePreviewRenderer: () => null,
}));
const adapter = axios.defaults.adapter;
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
it('local_boot_has_no_product_requests, including focus and direct gated navigation', async () => {
  const lib = localLibraryFixture('library-' + crypto.randomUUID());
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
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
  const composition: ProductComposition = {
    screens: { editor: LocalEditor },
    auth,
    createServices: (context) =>
      createProductServices({
        context,
        session: auth.session,
        localLibraryHost: lib.host,
      }),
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
  fireEvent(window, new Event('focus'));
  fireEvent(document, new Event('visibilitychange'));
  await waitFor(() => expect(lib.journal.append).toHaveBeenCalled());
  for (const path of [
    '/teams/foreign-team',
    '/invitations#token=proof',
    '/settings/agents',
    '/shared-with-me',
  ]) {
    window.history.pushState(null, '', path);
    fireEvent.popState(window);
    await screen.findByText(/requires full access/i);
  }
  window.history.pushState(null, '', '/settings/profile');
  fireEvent.popState(window);
  await screen.findByText('Your files are stored on this device.');
  expect(accountRpc.get).not.toHaveBeenCalled();
  expect(accountRpc.record).not.toHaveBeenCalled();
  expect(profile).not.toHaveBeenCalled();
  expect(productRequests).toEqual([]);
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
  const nav = await screen.findByRole('navigation', {
    name: 'Settings navigation',
  });
  await userEvent.click(within(nav).getByRole('button', { name: 'Agents' }));
  expect(window.location.pathname).toBe('/settings/agents');
  const agents = await screen.findByRole('region', { name: 'Agents' });
  expect(
    within(agents).getByText('Connect your accounts to use agents in Crystal.'),
  ).toBeTruthy();
  expect(screen.queryByText(/requires full access/i)).toBeNull();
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
