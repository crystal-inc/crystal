import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
import type { AgentSessionModelOption } from '@repo/api-contracts';
import type { AgentModelCatalog } from '@/features/agent/application/agentSessionService';
import { getClientHost, type LocalAiHost } from '@/platform';
import { AgentsSettings } from '@/features/settings/AgentsSettings';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';

const themeStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/index.css'),
  'utf8',
);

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

/**
 * The agent service reading its model catalogue from `discover`. Settings reads models through the
 * service's own query cache (55f1c2801), so overriding `listModels` alone is not enough.
 */
function serviceDiscovering(
  client: QueryClient,
  discover: () => Promise<AgentModelCatalog>,
) {
  const service = createTestProductServices().agent;
  return {
    ...service,
    listModels: discover,
    queries: createAgentMetadataQueries(client, {
      models: () => discover(),
      sessions: async () => [],
    }),
  };
}

function model(
  adapterId: 'codex-cli' | 'claude-code-cli',
): AgentSessionModelOption {
  return {
    id: `device:${adapterId}:model`,
    displayName: adapterId,
    executionLocation: 'device',
    availability: 'available',
    vision: true,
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
  let models: AgentSessionModelOption[] = [];
  const discover = vi.fn(
    async (): Promise<AgentModelCatalog> => ({ models, diagnostics: [] }),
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
    acknowledge: async () => undefined,
    status: async () => null,
    dispose: async () => undefined,
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const service = serviceDiscovering(client, discover);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={service}>
        <AgentsSettings />
      </AgentSessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(screen.getAllByText('Setup needed')).toHaveLength(2),
  );
  const codex = screen.getByText('Codex').closest('details');
  if (!codex) throw new Error('Missing Codex connector');
  await user.click(within(codex).getByText('Connect'));
  await waitFor(() => expect(within(codex).getByText('Ready')).toBeTruthy());
  expect(within(codex).getByText('Ready').className).toContain(
    'text-[var(--dashboard-success)]',
  );
  const previousClass = document.documentElement.className;
  try {
    for (const dark of [false, true]) {
      document.documentElement.classList.toggle('dark', dark);
      const style = document.createElement('style');
      // Tailwind's build-time import is unrelated to the real theme declarations.
      style.textContent = themeStyles.replace('@import "tailwindcss";', '');
      document.head.append(style);
      // The status reads the dashboard's scope, which Settings opens.
      const surface = document.createElement('div');
      surface.className = 'dashboard-surface';
      document.body.append(surface);
      try {
        for (const token of ['--dashboard-success', '--dashboard-success-bg'])
          expect(
            getComputedStyle(surface).getPropertyValue(token).trim(),
          ).not.toBe('');
      } finally {
        surface.remove();
        style.remove();
      }
    }
  } finally {
    document.documentElement.className = previousClass;
  }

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
  await act(() => client.invalidateQueries({ queryKey: ['agent', 'models'] }));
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
  let refresh = false;
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => {
    if (refresh) await claude;
    return {
      models: refresh
        ? [model('codex-cli'), model('claude-code-cli')]
        : [model('codex-cli')],
      diagnostics: [],
    };
  });
  getClientHost().localAi = {
    ...getClientHost().localAi,
    prepareProvider: async () => undefined,
    connectProvider: async () => ({ phase: 'cancelled' }),
  } as LocalAiHost;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const service = serviceDiscovering(client, discover);
  render(
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={service}>
        <AgentsSettings />
      </AgentSessionProvider>
    </QueryClientProvider>,
  );
  try {
    const codex = within(screen.getByText('Codex').closest('details')!);
    const claudeRow = within(
      screen.getByText('Claude Code').closest('details')!,
    );
    await waitFor(() => expect(codex.getByText('Ready')).toBeTruthy());
    refresh = true;
    void client.invalidateQueries({ queryKey: ['agent', 'models'] });
    await waitFor(() => expect(claudeRow.getByText('Checking…')).toBeTruthy());
    await act(async () => finishClaude());
    await waitFor(() => expect(claudeRow.getByText('Ready')).toBeTruthy());
  } finally {
    finishClaude();
    client.clear();
  }
});
