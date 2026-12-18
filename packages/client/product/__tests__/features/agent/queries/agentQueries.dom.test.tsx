import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AgentCatalog } from '@repo/api-contracts';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as platform from '@/platform';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { AgentDiscoveryStartup } from '@/features/agent/queries/AgentDiscoveryStartup';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { useAgentLookImage } from '@/features/agent/queries/useAgentLookImage';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { createFakeAgentSessionService } from '../_fakeAgentSessionService';

afterEach(cleanup);

describe('agent queries', () => {
  it('loads models and sessions through the current service', async () => {
    const fake = createFakeAgentSessionService();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AgentSessionProvider service={fake.service}>
          {children}
        </AgentSessionProvider>
      </QueryClientProvider>
    );
    const models = renderHook(useAgentModels, { wrapper });
    const sessions = renderHook(() => useAgentSessions('doc-1'), { wrapper });
    await waitFor(() =>
      expect(
        models.result.current.isSuccess && sessions.result.current.isSuccess,
      ).toBe(true),
    );
    expect(models.result.current.data?.models[0]?.id).toBe(
      'crystal:e2e:scripted',
    );
    expect(sessions.result.current.data).toEqual([]);
    fake.service.dispose();
  });
});

it('loads an image only for a session and retires it on reader reset or account change', async () => {
  const first = createFakeAgentSessionService();
  const second = createFakeAgentSessionService();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let current = first.service;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={current}>{children}</AgentSessionProvider>
    </QueryClientProvider>
  );
  const view = renderHook(
    ({ sessionId }: { sessionId: string | null }) =>
      useAgentLookImage(sessionId, 'sha256:abc'),
    { initialProps: { sessionId: null as string | null }, wrapper },
  );
  expect(view.result.current.fetchStatus).toBe('idle');
  expect(first.service.readLookImage).not.toHaveBeenCalled();
  view.rerender({ sessionId: 'chat' });
  await waitFor(() =>
    expect(view.result.current.data).toBe('data:image/png;base64,iVBORw0KGgo='),
  );
  vi.mocked(first.service.readLookImage).mockResolvedValue({
    mediaType: 'image/png',
    base64: 'new-view',
  });
  await act(async () => first.service.timelines.reset('chat'));
  await waitFor(() =>
    expect(view.result.current.data).toBe('data:image/png;base64,new-view'),
  );
  view.unmount();
  first.service.dispose();
  current = second.service;
  let finish!: (value: { mediaType: 'image/png'; base64: string }) => void;
  vi.mocked(second.service.readLookImage).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const next = renderHook(() => useAgentLookImage('chat', 'sha256:abc'), {
    wrapper,
  });
  expect(next.result.current.data).toBeUndefined();
  await act(async () =>
    finish({ mediaType: 'image/png', base64: 'new-account' }),
  );
  await waitFor(() =>
    expect(next.result.current.data).toBe('data:image/png;base64,new-account'),
  );
  next.unmount();
  second.service.dispose();
  client.clear();
});

it('warms the device catalog at startup and refreshes models after provider installation', async () => {
  const fake = createFakeAgentSessionService({ models: [] });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let installed: (() => void) | undefined;
  const unlisten = vi.fn();
  const host = platform.getClientHost();
  const previousLocalAi = host.localAi;
  const catalog: AgentCatalog = {
    registry: 'current',
    agents: [
      {
        id: 'acp:fixture',
        displayName: 'ACP fixture',
        tier: 'popular',
        installed: 'crystal',
        signIn: 'signed-in',
      },
    ],
  };
  host.localAi = {
    agentCatalog: async () => catalog,
    onProviderToolsReady: async (listener) => {
      installed = listener;
      return unlisten;
    },
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'key',
    signDeviceChallenge: async () => 'signature',
    discover: async () => ({ models: [], diagnostics: [] }),
    execute: async function* () {},
    acknowledge: async () => undefined,
    status: async () => null,
    dispose: async () => undefined,
  };
  const { session } = signedInProductAuth();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <AuthServicesProvider session={session}>
        <AgentSessionProvider service={fake.service}>
          <AgentDiscoveryStartup />
          {children}
        </AgentSessionProvider>
      </AuthServicesProvider>
    </QueryClientProvider>
  );
  const view = renderHook(useAgentModels, { wrapper });
  try {
    await waitFor(() =>
      expect(
        fake.service.queries.client.getQueryData(agentQueryKeys.catalog()),
      ).toEqual(catalog),
    );
    await waitFor(() => expect(view.result.current.data?.models).toEqual([]));
    let finishOld!: (
      catalogue: Awaited<ReturnType<typeof fake.service.listModels>>,
    ) => void;
    vi.mocked(fake.service.listModels).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    const old = fake.service.queries.client.refetchQueries({
      queryKey: ['agent', 'models'],
    });
    await waitFor(() => expect(finishOld).toBeDefined());
    const available = {
      executionLocation: 'device' as const,
      availability: 'available' as const,
      vision: false,
      id: 'device:codex-cli:fixture',
      displayName: 'Installed model',
    };
    vi.mocked(fake.service.listModels).mockResolvedValue({
      models: [available],
      diagnostics: [],
    });
    await act(async () => {
      installed?.();
      finishOld({ models: [], diagnostics: [] });
      await old;
    });
    await waitFor(() =>
      expect(view.result.current.data?.models).toEqual([available]),
    );
  } finally {
    view.unmount();
    host.localAi = previousLocalAi;
    client.clear();
    fake.service.dispose();
  }
  expect(unlisten).toHaveBeenCalledOnce();
});
