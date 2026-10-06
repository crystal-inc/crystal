import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  act,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  AgentModelDiscovery,
  AgentModelSummary,
} from '@repo/api-contracts';
import { getClientHost, type LocalAiHost } from '@/platform';
import { AgentsSettings } from '@/features/settings/AgentsSettings';
import { ConversationProvider } from '@/features/conversations/context/ConversationContext';
import { createLocalProductServices } from '@/createLocalProductServices';

vi.mock('@/features/auth/core/hooks/useSession', () => ({
  useSession: () => ({
    status: 'authenticated',
    principal: { userId: 'user', sessionId: 'session' },
  }),
}));

const previousLocalAi = getClientHost().localAi;
afterEach(() => {
  cleanup();
  getClientHost().localAi = previousLocalAi;
});

function model(adapterId: 'codex-cli' | 'claude-code-cli'): AgentModelSummary {
  return {
    id: adapterId,
    displayName: adapterId,
    executionLocation: 'device',
    availability: 'available',
    deviceModel: {
      adapterId,
      runtimeModelId: 'model',
      capabilities: {
        streaming: true,
        tools: true,
        structuredOutput: true,
        vision: true,
      },
    },
  };
}

it('offers no installer or sign-in controls on a host without managed agents', () => {
  render(<AgentsSettings />);
  expect(
    screen.getByRole('heading', { name: 'Agents are available on desktop' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
});

it('reads provider readiness and refreshes shared model discovery after a connection', async () => {
  let models: AgentModelSummary[] = [];
  const discover = vi.fn(
    async (): Promise<AgentModelDiscovery> => ({ models, diagnostics: [] }),
  );
  const prepareProvider = vi.fn<NonNullable<LocalAiHost['prepareProvider']>>(
    async (provider, report) => {
      if (provider === 'codex') models = [...models, model('codex-cli')];
      report({ phase: 'ready' });
    },
  );
  const connectProvider = vi.fn<NonNullable<LocalAiHost['connectProvider']>>(
    async (provider, request) => {
      expect(provider).toBe('claude');
      models = [...models, model('claude-code-cli')];
      return { phase: 'connected', method: request.method, accountLabel: null };
    },
  );
  getClientHost().localAi = {
    prepareProvider,
    connectProvider,
    bindPrincipal: async () => undefined,
    deviceId: async () => 'device',
    publicKey: async () => 'public-key',
    signDeviceChallenge: async () => 'signature',
    discover,
    execute: async function* () {},
    receiveMedia: async () => undefined,
    acknowledge: async () => undefined,
    status: async () => null,
    onCanvasRequest: () => () => undefined,
    dispose: async () => undefined,
  };
  const service = createLocalProductServices().conversations;
  if (!service.aiExecution) throw new Error('AI_EXECUTION_UNAVAILABLE');
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <ConversationProvider
        service={{
          ...service,
          aiExecution: { ...service.aiExecution, discover },
        }}
      >
        <AgentsSettings />
      </ConversationProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(screen.getAllByText('Setup needed')).toHaveLength(2),
  );
  const codex = screen.getByText('Codex').closest('details');
  if (!codex) throw new Error('Missing Codex connector');
  await user.click(within(codex).getByText('Connect'));
  await waitFor(() => expect(within(codex).getByText('Ready')).toBeTruthy());
  expect(connectProvider).not.toHaveBeenCalled();
  const claude = screen.getByText('Claude Code').closest('details');
  if (!claude) throw new Error('Missing Claude connector');
  expect(within(claude).getByText('Setup needed')).toBeTruthy();
  await user.click(within(claude).getByText('Connect'));
  await waitFor(() => expect(prepareProvider).toHaveBeenCalledTimes(2));
  expect(prepareProvider.mock.calls[1]?.[0]).toBe('claude');
  await user.click(
    within(claude).getByRole('button', { name: 'Connect with subscription' }),
  );
  await waitFor(() => expect(within(claude).getByText('Ready')).toBeTruthy());
  expect(discover).toHaveBeenCalledTimes(4);
  expect(connectProvider.mock.calls[0]?.[1]).toEqual({
    action: 'start',
    method: 'subscription',
  });
  discover.mockResolvedValueOnce({
    models: [],
    diagnostics: [
      { code: 'agent.device-disconnected', message: 'Helper unavailable' },
    ],
  });
  await act(() =>
    client.invalidateQueries({ queryKey: ['ai', 'available-agent-models'] }),
  );
  await waitFor(() =>
    expect(screen.getAllByText('Unavailable')).toHaveLength(2),
  );
  expect(screen.queryByText('Not connected')).toBeNull();
  client.clear();
});

it('shows ready Codex while Claude is still being checked', async () => {
  let finishClaude!: () => void;
  const claude = new Promise<void>((resolve) => {
    finishClaude = resolve;
  });
  const discover = async (
    onProgress?: (value: AgentModelDiscovery) => void,
  ): Promise<AgentModelDiscovery> => {
    onProgress?.({ models: [model('codex-cli')], diagnostics: [] });
    await claude;
    return {
      models: [model('codex-cli'), model('claude-code-cli')],
      diagnostics: [],
    };
  };
  getClientHost().localAi = {
    ...getClientHost().localAi,
    prepareProvider: async () => undefined,
    connectProvider: async () => ({ phase: 'cancelled' }),
  } as LocalAiHost;
  const service = createLocalProductServices().conversations;
  if (!service.aiExecution) throw new Error('AI_EXECUTION_UNAVAILABLE');
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConversationProvider
        service={{
          ...service,
          aiExecution: { ...service.aiExecution, discover },
        }}
      >
        <AgentsSettings />
      </ConversationProvider>
    </QueryClientProvider>,
  );
  try {
    const codex = within(screen.getByText('Codex').closest('details')!);
    const claudeRow = within(
      screen.getByText('Claude Code').closest('details')!,
    );
    await waitFor(() => expect(codex.getByText('Ready')).toBeTruthy());
    expect(claudeRow.getByText('Checking…')).toBeTruthy();
    await act(async () => finishClaude());
    await waitFor(() => expect(claudeRow.getByText('Ready')).toBeTruthy());
  } finally {
    finishClaude();
    client.clear();
  }
});
