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
import type {
  AgentCatalog,
  AgentCatalogEntry,
  AgentSessionModelOption,
} from '@repo/api-contracts';
import type { AgentModelCatalog } from '@/features/agent/application/agentSessionService';
import { getClientHost, type LocalAiHost } from '@/platform';
import { AgentsSettings } from '@/features/settings/AgentsSettings';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';

const themeStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/index.css'),
  'utf8',
);

const previousLocalAi = getClientHost().localAi;
const releaseQueries: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const release of releaseQueries.splice(0)) release();
  getClientHost().localAi = previousLocalAi;
});

function renderManagedSettings(discover: () => Promise<AgentModelCatalog>) {
  const service = createTestProductServices().agent;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const queries = createAgentMetadataQueries(client, {
    models: discover,
    sessions: async () => [],
  });
  releaseQueries.push(() => {
    queries.dispose();
    client.clear();
  });
  render(
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={{ ...service, queries }}>
        <AgentsSettings />
      </AgentSessionProvider>
    </QueryClientProvider>,
  );
  return queries;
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

it('reads provider readiness and refreshes shared model discovery after a connection', async () => {
  let models: AgentSessionModelOption[] = [];
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => ({
    models,
    diagnostics: [],
  }));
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
  const user = userEvent.setup();
  const queries = renderManagedSettings(discover);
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
  await act(() => queries.invalidateModels());
  await waitFor(() =>
    expect(screen.getAllByText('Unavailable')).toHaveLength(2),
  );
  expect(screen.queryByText('Not connected')).toBeNull();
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
  const queries = renderManagedSettings(discover);
  try {
    const codex = within(screen.getByText('Codex').closest('details')!);
    const claudeRow = within(
      screen.getByText('Claude Code').closest('details')!,
    );
    await waitFor(() => expect(codex.getByText('Ready')).toBeTruthy());
    refresh = true;
    void queries.invalidateModels();
    await waitFor(() => expect(claudeRow.getByText('Checking…')).toBeTruthy());
    expect(codex.getByText('Ready')).toBeTruthy();
    await act(async () => finishClaude());
    await waitFor(() => expect(claudeRow.getByText('Ready')).toBeTruthy());
  } finally {
    finishClaude();
  }
});

function signedOutCodex(): AgentSessionModelOption {
  return {
    ...model('codex-cli'),
    availability: 'unavailable',
    unavailableReason: 'agent.provider-not-authenticated',
  };
}

function setUpSignedOutCodex(
  entry: Partial<AgentCatalogEntry>,
  connectPhase: 'connected' | 'cancelled' = 'connected',
) {
  let signedIn = false;
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => ({
    models: [signedIn ? model('codex-cli') : signedOutCodex()],
    diagnostics: [],
  }));
  const connectProvider = vi.fn<NonNullable<LocalAiHost['connectProvider']>>(
    async (_provider, request) => {
      if (connectPhase === 'cancelled') return { phase: 'cancelled' };
      signedIn = true;
      return { phase: 'connected', method: request.method, accountLabel: null };
    },
  );
  const prepareProvider = vi.fn<NonNullable<LocalAiHost['prepareProvider']>>(
    async (_provider, report) => report({ phase: 'ready' }),
  );
  const agentCatalog = async (): Promise<AgentCatalog> =>
    ({
      registry: 'current',
      agents: [
        {
          id: 'codex',
          displayName: 'Codex',
          tier: 'popular',
          everSignedIn: true,
          ...entry,
        } as AgentCatalogEntry,
      ],
    }) as AgentCatalog;
  getClientHost().localAi = {
    prepareProvider,
    connectProvider,
    agentCatalog,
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
  renderManagedSettings(discover);
  return { connectProvider };
}

const codexRow = () => {
  const row = screen.getByText('Codex').closest('details');
  if (!row) throw new Error('Missing Codex connector');
  return within(row);
};

it('shows a signed-out agent with one Reconnect that repeats the last sign-in', async () => {
  const { connectProvider } = setUpSignedOutCodex({
    lastSignInMethod: 'subscription',
  });
  const user = userEvent.setup();
  await waitFor(() => expect(codexRow().getByText('Signed out')).toBeTruthy());
  expect(codexRow().getByText('Signed out').className).toContain(
    'text-[var(--dashboard-warning)]',
  );
  const reconnect = codexRow().getByRole('button', { name: 'Reconnect' });
  await user.click(reconnect);
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  expect(connectProvider.mock.calls[0]?.[0]).toBe('codex');
  expect(connectProvider.mock.calls[0]?.[1]).toEqual({
    action: 'start',
    method: 'subscription',
  });
  await waitFor(() => expect(codexRow().getByText('Ready')).toBeTruthy());
  expect(screen.getByText('Codex').closest('details')?.open).toBe(false);
});

it('expands the row when a reconnect does not connect', async () => {
  const { connectProvider } = setUpSignedOutCodex(
    { lastSignInMethod: 'subscription' },
    'cancelled',
  );
  const user = userEvent.setup();
  await waitFor(() => expect(codexRow().getByText('Signed out')).toBeTruthy());
  await user.click(codexRow().getByRole('button', { name: 'Reconnect' }));
  await waitFor(() =>
    expect(screen.getByText('Codex').closest('details')?.open).toBe(true),
  );
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(
    (
      codexRow().getByRole('radio', {
        name: 'Subscription',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});

it('expands with Direct API chosen, and connects nothing, for an agent last signed in with a key', async () => {
  const { connectProvider } = setUpSignedOutCodex({ lastSignInMethod: 'api' });
  const user = userEvent.setup();
  await waitFor(() => expect(codexRow().getByText('Signed out')).toBeTruthy());
  await user.click(codexRow().getByRole('button', { name: 'Reconnect' }));
  await waitFor(() =>
    expect(screen.getByText('Codex').closest('details')?.open).toBe(true),
  );
  expect(
    (codexRow().getByRole('radio', { name: 'Direct API' }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect(connectProvider).not.toHaveBeenCalled();
});

it('renders the row marks through AgentMark', async () => {
  setUpSignedOutCodex({});
  await waitFor(() => expect(codexRow().getByText('Signed out')).toBeTruthy());
  const mark = screen
    .getByText('Codex')
    .closest('details')
    ?.querySelector('svg')?.parentElement;
  expect(mark?.className).toContain('size-7');
  expect(mark?.className).toContain('rounded-[6px]');
});

it('shows a terminal-only signed-out agent with its command and no button', async () => {
  setUpSignedOutCodex({
    loginCommand: 'codex login',
    signInMethods: [{ id: 'terminal', name: 'Terminal', kind: 'terminal' }],
  } as Partial<AgentCatalogEntry>);
  await waitFor(() => expect(codexRow().getByText('Signed out')).toBeTruthy());
  expect(codexRow().queryByRole('button', { name: 'Reconnect' })).toBeNull();
  expect(codexRow().getByText('codex login')).toBeTruthy();
  expect(codexRow().getByRole('button', { name: 'Copy command' })).toBeTruthy();
});
