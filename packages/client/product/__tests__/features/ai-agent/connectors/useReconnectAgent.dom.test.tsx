import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { AgentCatalog, AgentCatalogEntry } from '@repo/api-contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import {
  useReconnectAgent,
  type ReconnectOutcome,
} from '@/features/ai-agent/connectors/core/hooks/useReconnectAgent';

const connectAgent = vi.fn();
const connectProvider = vi.fn();
let client: QueryClient;
let queries: ReturnType<typeof createAgentMetadataQueries>;

vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useOptionalAgentSessionService: () => ({ queries }),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    localAi: {
      connectAgent,
      connectProvider,
      agentCatalog: async () => catalog,
    },
  }),
}));

let catalog: AgentCatalog;
const entry = (extra: Partial<AgentCatalogEntry>): AgentCatalogEntry =>
  ({ displayName: 'Agent', tier: 'popular', ...extra }) as AgentCatalogEntry;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queries = createAgentMetadataQueries(client, {
    models: async () => ({ models: [], diagnostics: [] }),
    sessions: async () => [],
  });
  catalog = {
    registry: 'current',
    agents: [
      entry({
        id: 'acp:gemini',
        lastSignInMethod: 'oauth',
        signInMethods: [
          { id: 'api-key', name: 'API key', kind: 'api-key' },
          { id: 'oauth', name: 'Google', kind: 'agent' },
        ],
      }),
      entry({ id: 'acp:opencode', lastSignInMethod: 'terminal' }),
      entry({ id: 'claude', lastSignInMethod: 'subscription' }),
      entry({ id: 'codex', lastSignInMethod: 'api' }),
    ],
  };
  client.setQueryData(agentQueryKeys.catalog(), catalog);
  connectAgent.mockReset();
  connectProvider.mockReset();
});
afterEach(() => {
  cleanup();
  client.clear();
});

function setup() {
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useReconnectAgent(), { wrapper }), invalidate };
}

const invalidatedKeys = (spy: ReturnType<typeof setup>['invalidate']) =>
  spy.mock.calls.map(([filters]) => filters?.queryKey);

it('repeats the recorded ACP method and refreshes models and catalog', async () => {
  const keys = [
    queries.modelsOptions().queryKey,
    queries.modelsOptions('doc', 'library').queryKey,
  ];
  const otherOwner = [...agentQueryKeys.models(), 'other-owner', 0];
  for (const key of [...keys, otherOwner]) {
    client.setQueryData(key, { models: [], diagnostics: [] });
  }
  connectAgent.mockResolvedValue({ phase: 'connected' });
  const { result, invalidate } = setup();
  let outcome: ReconnectOutcome | undefined;
  await act(async () => {
    outcome = await result.current.reconnect('acp:gemini');
  });
  expect(outcome).toBe('connected');
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  expect(invalidatedKeys(invalidate)).toContainEqual(agentQueryKeys.catalog());
  for (const key of keys)
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryState(otherOwner)?.isInvalidated).toBe(false);
  expect(result.current.pendingAgentId).toBeNull();
});

it('re-checks an ACP agent last signed in through a terminal', async () => {
  connectAgent.mockResolvedValue({ phase: 'not-signed-in' });
  const { result } = setup();
  let outcome: ReconnectOutcome | undefined;
  await act(async () => {
    outcome = await result.current.reconnect('acp:opencode');
  });
  expect(outcome).toBe('not-signed-in');
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:opencode',
    undefined,
    expect.any(AbortSignal),
  );
});

it('repeats a native subscription sign-in', async () => {
  connectProvider.mockResolvedValue({ phase: 'connected' });
  const { result } = setup();
  let outcome: ReconnectOutcome | undefined;
  await act(async () => {
    outcome = await result.current.reconnect('claude');
  });
  expect(outcome).toBe('connected');
  expect(connectProvider).toHaveBeenCalledWith(
    'claude',
    { action: 'start', method: 'subscription' },
    expect.any(AbortSignal),
  );
});

it('asks for a key without calling the host or invalidating', async () => {
  const { result, invalidate } = setup();
  let outcome: ReconnectOutcome | undefined;
  await act(async () => {
    outcome = await result.current.reconnect('codex');
  });
  expect(outcome).toBe('needs-api-key');
  expect(connectProvider).not.toHaveBeenCalled();
  expect(connectAgent).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
});

it('cancel aborts the host signal and resolves cancelled without invalidating', async () => {
  let signal!: AbortSignal;
  connectAgent.mockImplementation(
    (_id: string, _method: string, next: AbortSignal) => {
      signal = next;
      return new Promise((resolve) =>
        next.addEventListener('abort', () => resolve({ phase: 'cancelled' })),
      );
    },
  );
  const { result, invalidate } = setup();
  let pending!: Promise<ReconnectOutcome>;
  act(() => {
    pending = result.current.reconnect('acp:gemini');
  });
  expect(result.current.pendingAgentId).toBe('acp:gemini');
  act(() => result.current.cancel());
  expect(signal.aborted).toBe(true);
  await act(async () => {
    await expect(pending).resolves.toBe('cancelled');
  });
  expect(invalidate).not.toHaveBeenCalled();
  expect(result.current.pendingAgentId).toBeNull();
});

it('maps whatever is thrown while its own signal is aborted to cancelled', async () => {
  connectAgent.mockImplementation(
    (_id: string, _method: string, next: AbortSignal) =>
      new Promise((_resolve, reject) =>
        next.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        ),
      ),
  );
  const { result, invalidate } = setup();
  let pending!: Promise<ReconnectOutcome>;
  act(() => {
    pending = result.current.reconnect('acp:gemini');
  });
  act(() => result.current.cancel());
  await expect(pending).resolves.toBe('cancelled');
  expect(invalidate).not.toHaveBeenCalled();
});

it('maps a thrown AUTH_CANCELLED to cancelled and any other throw to failed', async () => {
  const { result, invalidate } = setup();
  connectAgent.mockRejectedValueOnce(new Error('AUTH_CANCELLED'));
  let outcome: ReconnectOutcome | undefined;
  await act(async () => {
    outcome = await result.current.reconnect('acp:gemini');
  });
  expect(outcome).toBe('cancelled');
  expect(invalidate).not.toHaveBeenCalled();
  connectAgent.mockRejectedValueOnce(new Error('boom'));
  await act(async () => {
    outcome = await result.current.reconnect('acp:gemini');
  });
  expect(outcome).toBe('failed');
  expect(invalidatedKeys(invalidate)).toContainEqual(agentQueryKeys.catalog());
});

it('a second reconnect cancels the first', async () => {
  const signals: AbortSignal[] = [];
  connectAgent.mockImplementation(
    (_id: string, _method: string, next: AbortSignal) => {
      signals.push(next);
      return new Promise((resolve) =>
        next.addEventListener('abort', () => resolve({ phase: 'cancelled' })),
      );
    },
  );
  const { result } = setup();
  let first!: Promise<ReconnectOutcome>;
  act(() => {
    first = result.current.reconnect('acp:gemini');
  });
  act(() => {
    void result.current.reconnect('acp:opencode');
  });
  expect(signals[0]!.aborted).toBe(true);
  expect(signals[1]!.aborted).toBe(false);
  await expect(first).resolves.toBe('cancelled');
  act(() => result.current.cancel());
});

it('unmount aborts the running reconnect', () => {
  let signal!: AbortSignal;
  connectAgent.mockImplementation(
    (_id: string, _method: string, next: AbortSignal) => {
      signal = next;
      return new Promise(() => {});
    },
  );
  const { result, unmount } = setup();
  act(() => {
    void result.current.reconnect('acp:gemini');
  });
  unmount();
  expect(signal.aborted).toBe(true);
});

it('rechecks an agent without a method and leaves the queries alone when nothing changed', async () => {
  connectAgent.mockResolvedValue({ phase: 'not-signed-in' });
  const { result, invalidate } = setup();
  await act(async () => {
    await result.current.recheck('acp:opencode');
  });
  expect(connectAgent).toHaveBeenCalledExactlyOnceWith(
    'acp:opencode',
    undefined,
    expect.any(AbortSignal),
  );
  expect(invalidatedKeys(invalidate)).toEqual([]);
});

it('refreshes models and catalog when a recheck finds the agent signed in', async () => {
  const key = queries.modelsOptions().queryKey;
  client.setQueryData(key, { models: [], diagnostics: [] });
  connectAgent.mockResolvedValue({ phase: 'connected' });
  const { result, invalidate } = setup();
  await act(async () => {
    await result.current.recheck('acp:opencode');
  });
  expect(invalidatedKeys(invalidate)).toContainEqual(agentQueryKeys.catalog());
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});

it('skips a recheck of an agent that is already being checked or signed in', async () => {
  let finish: (value: { phase: 'not-signed-in' }) => void = () => undefined;
  connectAgent.mockImplementation(
    () => new Promise((resolve) => (finish = resolve)),
  );
  const { result } = setup();
  let first: Promise<void> | undefined;
  act(() => {
    first = result.current.recheck('acp:opencode');
  });
  await act(async () => {
    await result.current.recheck('acp:opencode');
  });
  expect(connectAgent).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ phase: 'not-signed-in' });
    await first;
  });
  // A sign-in of the agent in flight blocks a check of it.
  act(() => {
    void result.current.reconnect('acp:opencode');
  });
  await act(async () => {
    await result.current.recheck('acp:opencode');
  });
  expect(connectAgent).toHaveBeenCalledTimes(2);
  expect(connectAgent.mock.calls[1]![1]).toBeUndefined();
  await act(async () => {
    finish({ phase: 'not-signed-in' });
  });
});

it('aborts a running recheck of the same agent when it reconnects', async () => {
  let checkSignal: AbortSignal | undefined;
  connectAgent.mockImplementationOnce(
    (_id: string, _method: string | undefined, signal: AbortSignal) => {
      checkSignal = signal;
      return new Promise(() => undefined);
    },
  );
  connectAgent.mockResolvedValue({ phase: 'connected' });
  const { result } = setup();
  act(() => {
    void result.current.recheck('acp:opencode');
  });
  expect(checkSignal?.aborted).toBe(false);
  await act(async () => {
    await result.current.reconnect('acp:opencode');
  });
  expect(checkSignal?.aborted).toBe(true);
});
