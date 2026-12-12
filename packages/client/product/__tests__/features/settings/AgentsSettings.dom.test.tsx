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

vi.mock('@/features/ai-agent/ui/AgentMark', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/ai-agent/ui/AgentMark')>();
  return {
    AgentMark: (props: React.ComponentProps<typeof actual.AgentMark>) => (
      <span data-agent-mark={`${props.agentId}:${props.size}`}>
        <actual.AgentMark {...props} />
      </span>
    ),
  };
});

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

type Phase = 'connected' | 'cancelled' | 'throws' | 'hangs';

function signedOut(
  adapterId: 'codex-cli' | 'claude-code-cli',
): AgentSessionModelOption {
  return {
    ...model(adapterId),
    availability: 'unavailable',
    unavailableReason: 'agent.provider-not-authenticated',
  };
}

function setUpSignedOut(options: {
  entries?: Partial<Record<'codex' | 'claude', Partial<AgentCatalogEntry>>>;
  phases?: Partial<Record<'codex' | 'claude', Phase>>;
  catalog?: () => Promise<void>;
  ready?: readonly ('codex' | 'claude')[];
}) {
  const signedIn = new Set<string>(options.ready);
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => ({
    models: [
      signedIn.has('codex') ? model('codex-cli') : signedOut('codex-cli'),
      signedIn.has('claude')
        ? model('claude-code-cli')
        : signedOut('claude-code-cli'),
    ],
    diagnostics: [],
  }));
  const connectProvider = vi.fn<NonNullable<LocalAiHost['connectProvider']>>(
    async (provider, request, signal) => {
      const phase = options.phases?.[provider] ?? 'connected';
      if (phase === 'throws') throw new Error('boom');
      if (phase === 'hangs')
        return new Promise((resolve) =>
          signal.addEventListener('abort', () =>
            resolve({ phase: 'cancelled' }),
          ),
        );
      if (phase === 'cancelled') return { phase: 'cancelled' };
      signedIn.add(provider);
      return { phase: 'connected', method: request.method, accountLabel: null };
    },
  );
  const agentCatalog = async (): Promise<AgentCatalog> => {
    await options.catalog?.();
    return {
      registry: 'current',
      agents: (['codex', 'claude'] as const).map(
        (id) =>
          ({
            id,
            displayName: id,
            tier: 'popular',
            everSignedIn: true,
            ...options.entries?.[id],
          }) as AgentCatalogEntry,
      ),
    } as AgentCatalog;
  };
  getClientHost().localAi = {
    prepareProvider: vi.fn(async (_provider, report) =>
      report({ phase: 'ready' }),
    ),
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

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest('details');
  if (!row) throw new Error(`Missing ${name} connector`);
  return row;
};
const reconnectOf = (name: string) =>
  within(rowOf(name)).getByText('Reconnect');
const summaryOf = (name: string) => {
  const summary = rowOf(name).querySelector('summary');
  if (!summary) throw new Error('Missing summary');
  return summary;
};
const signedOutShown = (name: string) =>
  waitFor(() =>
    expect(within(rowOf(name)).getByText('Signed out')).toBeTruthy(),
  );

it('shows a signed-out agent with one Reconnect that repeats the last sign-in', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'subscription' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  expect(within(rowOf('Codex')).getByText('Signed out').className).toContain(
    'text-[var(--dashboard-warning)]',
  );
  expect(reconnectOf('Codex').tagName).toBe('SPAN');
  expect(rowOf('Codex').querySelector('summary button')).toBeNull();
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  expect(connectProvider.mock.calls[0]?.[0]).toBe('codex');
  expect(connectProvider.mock.calls[0]?.[1]).toEqual({
    action: 'start',
    method: 'subscription',
  });
  await waitFor(() =>
    expect(within(rowOf('Codex')).getByText('Ready')).toBeTruthy(),
  );
  expect(rowOf('Codex').open).toBe(false);
});

// A browser turns Enter and Space on a focused <summary> into a click; jsdom's keyboard
// simulation does not, so the test sends that click to the focused summary.
it('reconnects when the focused row is activated without toggling it', async () => {
  const { connectProvider } = setUpSignedOut({});
  await signedOutShown('Codex');
  await signedOutShown('Claude Code');
  summaryOf('Codex').focus();
  expect(document.activeElement).toBe(summaryOf('Codex'));
  act(() => summaryOf('Codex').click());
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  expect(rowOf('Codex').open).toBe(false);
  summaryOf('Claude Code').focus();
  act(() => summaryOf('Claude Code').click());
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));
  expect(connectProvider.mock.calls[1]?.[0]).toBe('claude');
  expect(rowOf('Claude Code').open).toBe(false);
});

it('expands the row, with the last method chosen, when a reconnect fails', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'subscription' } },
    phases: { codex: 'throws' },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(true));
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(
    (
      within(rowOf('Codex')).getByRole('radio', {
        name: 'Subscription',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});

it('expands with Direct API chosen, and connects nothing, for an agent last signed in with a key', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'api' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(true));
  expect(
    (
      within(rowOf('Codex')).getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(connectProvider).not.toHaveBeenCalled();
});

it('leaves the row as it was when the reconnect is cancelled', async () => {
  const { connectProvider } = setUpSignedOut({
    phases: { codex: 'cancelled' },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  await act(async () => undefined);
  expect(rowOf('Codex').open).toBe(false);
});

it('does not open a row whose reconnect another row aborted', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { claude: 'hangs' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await signedOutShown('Claude Code');
  await user.click(reconnectOf('Claude Code'));
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));
  await act(async () => undefined);
  expect(rowOf('Claude Code').open).toBe(false);
});

it('shows a pending reconnect as Reconnecting…, disabled, and ignores clicks on it', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { codex: 'hangs' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  const pending = await within(rowOf('Codex')).findByText('Reconnecting…');
  expect(within(rowOf('Codex')).queryByText('Reconnect')).toBeNull();
  expect(pending.getAttribute('aria-disabled')).toBe('true');
  expect(pending.className).toContain('opacity-50');
  expect(summaryOf('Codex').getAttribute('aria-disabled')).toBe('true');
  await user.click(pending);
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(rowOf('Codex').open).toBe(false);
});

it('keeps Setup needed out of view until the catalog has said whether the agent was signed in', async () => {
  let answer!: () => void;
  const gate = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const { connectProvider } = setUpSignedOut({ catalog: () => gate });
  await waitFor(() =>
    expect(
      (getClientHost().localAi?.discover as ReturnType<typeof vi.fn>).mock.calls
        .length,
    ).toBeGreaterThan(0),
  );
  await act(async () => undefined);
  expect(screen.queryByText('Setup needed')).toBeNull();
  await act(async () => answer());
  await signedOutShown('Codex');
  expect(connectProvider).not.toHaveBeenCalled();
});

it('renders the row marks through AgentMark', async () => {
  setUpSignedOut({});
  await signedOutShown('Codex');
  const mark = rowOf('Codex').querySelector('[data-agent-mark]');
  expect(mark?.getAttribute('data-agent-mark')).toBe('codex:row');
  expect(
    rowOf('Claude Code')
      .querySelector('[data-agent-mark]')
      ?.getAttribute('data-agent-mark'),
  ).toBe('claude:row');
});

it('shows a terminal-only agent’s command below the collapsed row, outside its summary, with no button', async () => {
  setUpSignedOut({
    entries: {
      codex: {
        loginCommand: 'codex login',
        signInMethods: [{ id: 'terminal', name: 'Terminal', kind: 'terminal' }],
      } as Partial<AgentCatalogEntry>,
    },
  });
  await signedOutShown('Codex');
  const row = rowOf('Codex');
  expect(within(row).queryByText('Reconnect')).toBeNull();
  expect(row.open).toBe(false);
  const command = screen.getByText('codex login');
  expect(row.contains(command)).toBe(false);
  expect(summaryOf('Codex').contains(command)).toBe(false);
  const line = command.closest('.command-chip-on-dashboard') as HTMLElement;
  expect(line).toBeTruthy();
  expect(line.className).toContain('mt-2');
  expect(line.className).toContain('mb-5');
  expect(line.className).toContain('max-w-[380px]');
  expect(row.parentElement?.contains(line)).toBe(true);
  expect(
    within(line).getByRole('button', { name: 'Copy command' }),
  ).toBeTruthy();
});

it('closes an open signed-out row from its header without connecting again', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'api' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(true));
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(false));
  expect(connectProvider).not.toHaveBeenCalled();
});

it('closes a row opened by a failed reconnect with one connect only', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { codex: 'throws' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(true));
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(false));
  expect(connectProvider).toHaveBeenCalledTimes(1);
});

it('keeps a hand-picked method on a ready row after closing and reopening it', async () => {
  setUpSignedOut({ ready: ['codex'] });
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Codex')).getByText('Ready')).toBeTruthy(),
  );
  await user.click(summaryOf('Codex'));
  await user.click(
    within(rowOf('Codex')).getByRole('radio', { name: 'Direct API' }),
  );
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(false));
  await user.click(summaryOf('Codex'));
  await waitFor(() => expect(rowOf('Codex').open).toBe(true));
  expect(
    (
      within(rowOf('Codex')).getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});
