import './features/onboarding/_existingAccountRpc';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createProductServices } from '@/createProductServices';
import { createFakeWorkspaceCatalog } from './features/workspace-catalog/_fakeCatalog';
import { createFakeAgentSessionService } from './features/agent/_fakeAgentSessionService';
import { signedInProductAuth } from './features/auth/_testProductRuntime';
import * as platform from '@/platform';
import { localLibraryFixture } from './features/workspace-runtime/_library';
vi.mock('@/features/editor/devtools/EditorDevtools', async () => {
  const { useProductCapability } =
    await import('@/features/product-access/useProductAccess');
  const { useOptionalAgentSessionService } =
    await import('@/features/agent/context/AgentSessionContext');
  return {
    EditorDevtools: () => (
      <output aria-label='Runtime inspector'>
        {useProductCapability('crystal-ai') ? 'full' : 'local'}:
        {useOptionalAgentSessionService() ? 'agent' : 'empty'}
      </output>
    ),
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
it('full_keeps_agent_startup and exposes the explicit local library entry', async () => {
  const stopDeviceServices = vi.fn(async () => {});
  const startDeviceServices = vi.fn(async () => stopDeviceServices);
  const host = platform.getClientHost();
  const lib = localLibraryFixture('library-a');
  const models = vi.fn(async () => []);
  const ai = {
    discoverDeviceModels: models,
    connectDevice: vi.fn(),
    retryDeviceConnection: vi.fn(),
    getConnectionStatus: () => 'idle' as const,
    subscribeConnectionStatus: () => () => undefined,
    subscribeConnected: () => () => {},
    dispose: async () => {},
  };
  const unsupported = async () => {
    throw new Error('Unexpected native operation');
  };
  const localAi: platform.LocalAiHost = {
    bindPrincipal: unsupported,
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
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    localAi,
    startDeviceServices,
  });
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'pro' as const,
        revision: '1',
      }),
    },
  };
  const { catalog } = createFakeWorkspaceCatalog();
  const { service: agent } = createFakeAgentSessionService();
  const discoverModels = vi.spyOn(agent, 'listModels');
  render(
    <ProductApp
      composition={{
        screens: {},
        auth,
        createServices: (context) => ({
          ...createProductServices({
            context,
            session: auth.session,
            localLibraryHost: lib.host,
          }),
          aiExecution: ai,
          agent,
          workspaceCatalog: {
            createWorkspaceCatalog: async () => catalog,
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
            mutationOptions: { networkMode: 'always', retry: false },
          },
          workspacePreview: {
            createRenderer: () => null,
            createSource: vi.fn(),
            queryOptions: {
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
              retry: false,
            },
            mutationOptions: { networkMode: 'always', retry: false },
          },
        }),
      }}
    />,
  );
  await screen.findByRole('button', { name: 'On this device' });
  expect(startDeviceServices).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(discoverModels).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getAllByLabelText('Runtime inspector')).toHaveLength(1),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Runtime inspector').textContent).toBe(
      'full:agent',
    ),
  );
  cleanup();
  await waitFor(() => expect(stopDeviceServices).toHaveBeenCalledTimes(1));
});

it('returns from a native local library to the existing full catalog', async () => {
  const startDeviceServices = vi.fn(async () => () => {});
  const { fireEvent } = await import('@testing-library/react');
  const host = platform.getClientHost();
  const lib = localLibraryFixture();
  const { catalog } = createFakeWorkspaceCatalog();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    startDeviceServices,
  });
  const base = signedInProductAuth();
  const auth = {
    ...base,
    access: {
      read: async () => ({
        schemaVersion: 1 as const,
        userId: 'test-user',
        edition: 'pro' as const,
        revision: '1',
      }),
    },
  };
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${lib.ref.origin.libraryId}`,
  );
  render(
    <ProductApp
      composition={{
        screens: {},
        auth,
        createServices: (context, queryClient) => {
          const services = createProductServices({
            context,
            queryClient,
            session: auth.session,
            localLibraryHost: lib.host,
          });
          return {
            ...services,
            workspaceCatalog: {
              ...services.workspaceCatalog,
              createWorkspaceCatalog: async (signal, selection) =>
                selection?.kind === 'local'
                  ? services.workspaceCatalog.createWorkspaceCatalog(
                      signal,
                      selection,
                    )
                  : catalog,
              queryOptions: {
                networkMode: 'always',
                staleTime: Infinity,
                refetchOnWindowFocus: false,
                retry: false,
              },
              mutationOptions: { networkMode: 'always', retry: false },
            },
            workspacePreview: {
              createRenderer: () => null,
              createSource: vi.fn(),
              queryOptions: {
                networkMode: 'always',
                staleTime: Infinity,
                refetchOnWindowFocus: false,
                retry: false,
              },
              mutationOptions: { networkMode: 'always', retry: false },
            },
          };
        },
      }}
    />,
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Cloud projects' }),
  );
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  expect(startDeviceServices).toHaveBeenCalledTimes(1);
  expect(
    await screen.findByRole('button', { name: 'On this device' }),
  ).toBeTruthy();
});
