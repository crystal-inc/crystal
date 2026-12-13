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
  UserMcpServer,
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
  const codex = rowOf('Codex');
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(within(codex).getByText('Ready')).toBeTruthy());
  expect(primaryOf('Codex').className).toContain(
    'text-[var(--dashboard-text)]',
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
        for (const token of ['--dashboard-raised', '--dashboard-shadow'])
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
  const claude = rowOf('Claude Code');
  expect(within(claude).getByText('Setup needed')).toBeTruthy();
  await user.click(primaryOf('Claude Code'));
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
    const codex = within(rowOf('Codex')!);
    const claudeRow = within(rowOf('Claude Code')!);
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
  mcp?: Pick<LocalAiHost, 'userMcpServers' | 'connectUserMcp'>;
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
    ...options.mcp,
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

const mcpServers = [
  {
    id: 'a1',
    name: 'linear',
    transport: 'remote',
    host: 'mcp.linear.app',
    state: 'ready',
  },
  {
    id: 'a2',
    name: 'notion',
    transport: 'remote',
    host: 'mcp.notion.com',
    state: 'setup-needed',
  },
  {
    id: 'a3',
    name: 'figma',
    transport: 'remote',
    host: 'mcp.figma.com',
    state: 'signed-out',
  },
  { id: 'a4', name: 'github', transport: 'command', state: 'ready' },
] satisfies UserMcpServer[];

it('lists the user’s MCP servers with their state and available actions', async () => {
  const user = userEvent.setup();
  const userMcpServers = vi.fn(async () => ({ servers: mcpServers }));
  const connectUserMcp = vi.fn(async () => 'connected' as const);
  setUpSignedOut({
    mcp: {
      userMcpServers,
      connectUserMcp,
    },
  });
  const region = within(
    await screen.findByRole('region', { name: 'Your MCP servers' }),
  );
  expect(region.queryByRole('status')).toBeNull();
  expect(
    region
      .getAllByRole('button', { name: / · / })
      .map((button) => button.textContent),
  ).toEqual(['Ready', 'Setup needed', 'Signed out', 'Ready']);
  for (const subtitle of [
    'mcp.linear.app',
    'mcp.notion.com',
    'mcp.figma.com',
    'Local command',
  ]) {
    expect(region.getByText(subtitle)).toBeTruthy();
  }
  await user.click(region.getByRole('button', { name: 'Manage linear' }));
  const initialReads = userMcpServers.mock.calls.length;
  await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
  await waitFor(() =>
    expect(userMcpServers.mock.calls.length).toBeGreaterThan(initialReads),
  );

  const readsBeforeLocalRefresh = userMcpServers.mock.calls.length;
  await user.click(
    region.getByRole('button', { name: 'Ready · Refresh status for github' }),
  );
  await waitFor(() =>
    expect(userMcpServers.mock.calls.length).toBeGreaterThan(
      readsBeforeLocalRefresh,
    ),
  );
  await user.click(region.getByRole('button', { name: 'Manage github' }));
  await user.click(screen.getByRole('menuitem', { name: 'Copy server name' }));
  await expect(navigator.clipboard.readText()).resolves.toBe('github');
  expect(connectUserMcp).not.toHaveBeenCalled();
});

it('refreshes the MCP server after its browser sign-in settles', async () => {
  let state: UserMcpServer['state'] = 'setup-needed';
  const connectUserMcp = vi.fn<NonNullable<LocalAiHost['connectUserMcp']>>(
    async () => {
      state = 'ready';
      return 'connected';
    },
  );
  setUpSignedOut({
    mcp: {
      userMcpServers: async () => ({ servers: [{ ...mcpServers[1], state }] }),
      connectUserMcp,
    },
  });
  const region = within(
    await screen.findByRole('region', { name: 'Your MCP servers' }),
  );
  await userEvent
    .setup()
    .click(
      region.getByRole('button', { name: 'Setup needed · Connect for notion' }),
    );
  expect(await region.findByText('Ready')).toBeTruthy();
  expect(connectUserMcp).toHaveBeenCalledExactlyOnceWith(
    'a2',
    expect.any(AbortSignal),
  );
});

it('uses bundled MCP marks for recognized hosts and local tools', async () => {
  setUpSignedOut({
    mcp: {
      userMcpServers: async () => ({
        servers: [
          { ...mcpServers[0], name: 'Work projects' },
          { ...mcpServers[0], id: 'a5', host: 'example.com' },
          { ...mcpServers[3], name: 'pencil' },
        ],
      }),
    },
  });
  const region = within(
    await screen.findByRole('region', { name: 'Your MCP servers' }),
  );
  const markImage = (name: string) =>
    region
      .getByRole('heading', { name })
      .parentElement?.parentElement?.querySelector('img');

  expect(markImage('Work projects')?.getAttribute('src')).toContain(
    'linear.svg',
  );
  expect(markImage('linear')).toBeNull();
  expect(markImage('pencil')?.getAttribute('src')).toContain('pencil.png');
});

it('hides the MCP group when the helper returns no servers', async () => {
  const userMcpServers = vi.fn(async () => ({ servers: [] }));
  setUpSignedOut({ mcp: { userMcpServers } });
  await waitFor(() => expect(userMcpServers).toHaveBeenCalled());
  expect(screen.queryByRole('region', { name: 'Your MCP servers' })).toBeNull();
});

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest<HTMLElement>('[data-agent-row]');
  if (!row) throw new Error(`Missing ${name} connector`);
  return row;
};
const primaryOf = (name: string) =>
  within(rowOf(name)).getByRole<HTMLButtonElement>('button', { name: / · / });
const reconnectOf = (name: string) =>
  within(rowOf(name)).getByRole('button', {
    name: `Signed out · Reconnect for ${name}`,
  });
const connectorOpen = (name: string) =>
  rowOf(name).querySelector('details')?.open;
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
  expect(reconnectOf('Codex').textContent).toBe('Signed out');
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
  expect(connectorOpen('Codex')).toBe(false);
});

it('reconnects from the focused status button without opening the connection panel', async () => {
  const { connectProvider } = setUpSignedOut({});
  await signedOutShown('Codex');
  await signedOutShown('Claude Code');
  const user = userEvent.setup();
  primaryOf('Codex').focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  expect(connectorOpen('Codex')).toBe(false);
  primaryOf('Claude Code').focus();
  await user.keyboard(' ');
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(2));
  expect(connectProvider.mock.calls[1]?.[0]).toBe('claude');
  expect(connectorOpen('Claude Code')).toBe(false);
});

it('expands the row, with the last method chosen, when a reconnect fails', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'subscription' } },
    phases: { codex: 'throws' },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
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
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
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
  expect(connectorOpen('Codex')).toBe(false);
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
  expect(connectorOpen('Claude Code')).toBe(false);
});

it('shows a pending reconnect as Reconnecting…, disabled, and ignores clicks on it', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { codex: 'hangs' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(reconnectOf('Codex'));
  const pending = await within(rowOf('Codex')).findByText('Reconnecting…');
  expect(within(rowOf('Codex')).queryByText('Reconnect')).toBeNull();
  expect(primaryOf('Codex').disabled).toBe(true);
  await user.click(pending);
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(connectorOpen('Codex')).toBe(false);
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

it('shows descriptions and the shared marks for both native agents', async () => {
  setUpSignedOut({});
  await signedOutShown('Codex');
  const mark = rowOf('Codex').querySelector('[data-agent-mark]');
  expect(mark?.getAttribute('data-agent-mark')).toBe('codex:row');
  expect(
    within(rowOf('Codex')).getByText('OpenAI’s coding agent for the terminal'),
  ).toBeTruthy();
  expect(
    within(rowOf('Claude Code')).getByText(
      'Anthropic’s coding agent for editing code and running commands',
    ),
  ).toBeTruthy();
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
  expect(connectorOpen('Codex')).toBe(false);
  expect(
    within(row).queryByRole('button', { name: 'Manage Codex' }),
  ).toBeNull();
  const command = screen.getByText('codex login');
  expect(row.querySelector('details')?.contains(command)).toBe(false);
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
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  expect(connectProvider).not.toHaveBeenCalled();
});

it('closes a row opened by a failed reconnect with one connect only', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { codex: 'throws' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  expect(connectProvider).toHaveBeenCalledTimes(1);
});

it('keeps a hand-picked method on a ready row after closing and reopening it', async () => {
  setUpSignedOut({ ready: ['codex'] });
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Codex')).getByText('Ready')).toBeTruthy(),
  );
  await user.click(primaryOf('Codex'));
  await user.click(
    within(rowOf('Codex')).getByRole('radio', { name: 'Direct API' }),
  );
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  await user.click(primaryOf('Codex'));
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  expect(
    (
      within(rowOf('Codex')).getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
});

type AcpPhase = 'connected' | 'not-signed-in' | 'hangs';

function acpEntry(
  id: string,
  displayName: string,
  rest: Partial<AgentCatalogEntry> = {},
): AgentCatalogEntry {
  return {
    id: `acp:${id}`,
    displayName,
    tier: 'popular',
    ...rest,
  } as AgentCatalogEntry;
}

function setUpAcp(
  entries: readonly AgentCatalogEntry[],
  options: {
    prepare?: NonNullable<LocalAiHost['prepareAgent']>;
    phase?: AcpPhase;
    withAgentHost?: boolean;
  } = {},
) {
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => ({
    models: [],
    diagnostics: [],
  }));
  const catalogCalls = vi.fn();
  const prepareAgent = vi.fn<NonNullable<LocalAiHost['prepareAgent']>>(
    options.prepare ?? (async (_id, report) => report({ phase: 'ready' })),
  );
  const connectAgent = vi.fn<NonNullable<LocalAiHost['connectAgent']>>(
    async (_id, _method, signal) => {
      if (options.phase === 'hangs')
        return new Promise((resolve) =>
          signal.addEventListener('abort', () =>
            resolve({ phase: 'cancelled' }),
          ),
        );
      return options.phase === 'not-signed-in'
        ? { phase: 'not-signed-in' }
        : { phase: 'connected' };
    },
  );
  getClientHost().localAi = {
    prepareProvider: async (_provider, report) => report({ phase: 'ready' }),
    connectProvider: async () => ({ phase: 'cancelled' }),
    ...(options.withAgentHost === false ? {} : { prepareAgent, connectAgent }),
    agentCatalog: async (): Promise<AgentCatalog> => {
      catalogCalls();
      return {
        registry: 'current',
        agents: [
          { id: 'codex', displayName: 'codex', tier: 'popular' },
          { id: 'claude', displayName: 'claude', tier: 'popular' },
          ...entries,
        ] as AgentCatalogEntry[],
      };
    },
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
  return { prepareAgent, connectAgent, discover, catalogCalls };
}

const GEMINI_METHODS = [
  { id: 'oauth', name: 'Sign in with Google', kind: 'agent' },
  { id: 'api', name: 'Gemini API key', kind: 'api-key' },
] as const;

it('offers to install an uninstalled ACP agent without a Setup needed pill', async () => {
  let report!: Parameters<NonNullable<LocalAiHost['prepareAgent']>>[1];
  let finish!: () => void;
  const { prepareAgent } = setUpAcp(
    [acpEntry('gemini', 'Gemini', { description: 'Google’s coding agent' })],
    {
      prepare: async (_id, onProgress) => {
        report = onProgress;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
    },
  );
  const user = userEvent.setup();
  const install = await screen.findByRole('button', { name: 'Install' });
  const row = within(install.parentElement!.parentElement!);
  expect(row.queryByText('Setup needed')).toBeNull();
  expect(row.getByText('Google’s coding agent')).toBeTruthy();
  await user.click(install);
  await waitFor(() => expect(prepareAgent).toHaveBeenCalledTimes(1));
  expect(prepareAgent.mock.calls[0]?.[0]).toBe('acp:gemini');
  act(() =>
    report({ phase: 'downloading', receivedBytes: 50, totalBytes: 100 }),
  );
  expect(screen.getByText('Downloading Gemini…')).toBeTruthy();
  expect(
    screen
      .getByRole('progressbar', { name: 'Downloading Gemini' })
      .getAttribute('aria-valuenow'),
  ).toBe('50');
  expect(screen.getByText('50%')).toBeTruthy();
  act(() => report({ phase: 'verifying' }));
  expect(screen.getByText('Verifying Gemini…')).toBeTruthy();
  await act(async () => {
    report({ phase: 'ready' });
    finish();
  });
  expect(screen.getByText('Gemini is installed.')).toBeTruthy();
});

it('offers an installed ACP agent’s own sign-in methods beside Direct API and connects with the key', async () => {
  const { connectAgent } = setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      signInMethods: [...GEMINI_METHODS],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('Gemini')).toBeTruthy());
  const row = within(rowOf('Gemini'));
  await user.click(primaryOf('Gemini'));
  expect(row.getByRole('radio', { name: 'Sign in with Google' })).toBeTruthy();
  expect(
    (
      row.getByRole('radio', {
        name: 'Sign in with Google',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(row.queryByLabelText('Gemini API key')).toBeNull();
  await user.click(row.getByRole('radio', { name: 'Direct API' }));
  await user.type(row.getByLabelText('Gemini API key'), 'AIza-test-key-123');
  await user.click(row.getByRole('button', { name: 'Connect with API' }));
  await waitFor(() => expect(connectAgent).toHaveBeenCalledTimes(1));
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'api',
    expect.any(AbortSignal),
    'AIza-test-key-123',
  );
  await waitFor(() =>
    expect(row.getByText('Gemini connected with API.')).toBeTruthy(),
  );
  expect(rowOf('Gemini').textContent).not.toContain('AIza-test-key-123');
});

it('keeps Connect with API off until the key is one the helper could store', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      signInMethods: [...GEMINI_METHODS],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('Gemini')).toBeTruthy());
  const row = within(rowOf('Gemini'));
  await user.click(primaryOf('Gemini'));
  await user.click(row.getByRole('radio', { name: 'Direct API' }));
  const button = row.getByRole('button', {
    name: 'Connect with API',
  }) as HTMLButtonElement;
  await user.type(row.getByLabelText('Gemini API key'), 'short');
  expect(button.disabled).toBe(true);
  await user.type(row.getByLabelText('Gemini API key'), '-and-long-enough');
  expect(button.disabled).toBe(false);
});

it('signs in with the agent’s own method, named on its button', async () => {
  const { connectAgent } = setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      signInMethods: [...GEMINI_METHODS],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('Gemini')).toBeTruthy());
  const row = within(rowOf('Gemini'));
  await user.click(primaryOf('Gemini'));
  await user.click(row.getByRole('button', { name: 'Sign in with Google' }));
  await waitFor(() => expect(connectAgent).toHaveBeenCalledTimes(1));
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  await waitFor(() =>
    expect(row.getByText('Gemini connected with subscription.')).toBeTruthy(),
  );
});

it('shows a signed-out terminal-only ACP agent with its command and no button', async () => {
  setUpAcp([
    acpEntry('opencode', 'OpenCode', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      everSignedIn: true,
      loginCommand: 'opencode acp --login',
      signInMethods: [{ id: 'terminal', name: 'Terminal', kind: 'terminal' }],
    }),
  ]);
  await waitFor(() =>
    expect(within(rowOf('OpenCode')).getByText('Signed out')).toBeTruthy(),
  );
  expect(within(rowOf('OpenCode')).queryByText('Reconnect')).toBeNull();
  expect(within(rowOf('OpenCode')).queryByText('Connect')).toBeNull();
  expect(screen.getByText('opencode acp --login')).toBeTruthy();
});

it('reconnects a signed-out ACP agent with its last method, reading Reconnecting… meanwhile', async () => {
  const { connectAgent } = setUpAcp(
    [
      acpEntry('gemini', 'Gemini', {
        installed: 'crystal',
        signIn: 'not-signed-in',
        everSignedIn: true,
        lastSignInMethod: 'oauth',
        signInMethods: [...GEMINI_METHODS],
      }),
    ],
    { phase: 'hangs' },
  );
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Signed out')).toBeTruthy(),
  );
  await user.click(reconnectOf('Gemini'));
  const pending = await within(rowOf('Gemini')).findByText('Reconnecting…');
  expect(primaryOf('Gemini').disabled).toBe(true);
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  await user.click(pending);
  expect(connectAgent).toHaveBeenCalledTimes(1);
});

it('expands a key-signed ACP agent’s row with Direct API chosen when Reconnect is pressed', async () => {
  const { connectAgent } = setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      everSignedIn: true,
      lastSignInMethod: 'api',
      signInMethods: [...GEMINI_METHODS],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Signed out')).toBeTruthy(),
  );
  await user.click(reconnectOf('Gemini'));
  await waitFor(() => expect(connectorOpen('Gemini')).toBe(true));
  expect(
    (
      within(rowOf('Gemini')).getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(connectAgent).not.toHaveBeenCalled();
});

it('offers a ready agent’s management actions from its chevron', async () => {
  const { connectAgent, catalogCalls } = setUpAcp([
    acpEntry('gemini', 'Gemini', { installed: 'user', signIn: 'signed-in' }),
  ]);
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Ready')).toBeTruthy(),
  );
  const user = userEvent.setup();
  const manage = within(rowOf('Gemini')).getByRole('button', {
    name: 'Manage Gemini',
  });
  await user.click(manage);
  expect(connectorOpen('Gemini')).toBe(false);
  const catalogReads = catalogCalls.mock.calls.length;
  await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
  await waitFor(() =>
    expect(catalogCalls.mock.calls.length).toBeGreaterThan(catalogReads),
  );
  expect(connectAgent).not.toHaveBeenCalled();
  await user.click(manage);
  await user.click(screen.getByRole('menuitem', { name: 'Change connection' }));
  await waitFor(() => expect(connectorOpen('Gemini')).toBe(true));
});

it('keeps an agent that is still being checked at Checking…', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', { installed: 'user', signIn: 'checking' }),
  ]);
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Checking…')).toBeTruthy(),
  );
});

it('shows a failed check as Setup needed and the agent’s own message in the expanded row', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'user',
      signIn: 'failed',
      unavailableMessage: 'Gemini could not start: missing runtime.',
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Setup needed')).toBeTruthy(),
  );
  expect(within(rowOf('Gemini')).queryByText(/missing runtime/)).toBeNull();
  await user.click(primaryOf('Gemini'));
  expect(
    within(rowOf('Gemini')).getByText(
      'Gemini could not start: missing runtime.',
    ),
  ).toBeTruthy();
});

it('opens a searchable dialog for the other agents without extending the settings list', async () => {
  setUpAcp([
    acpEntry('zed', 'Zed Agent', { tier: 'other' }),
    acpEntry('gemini', 'Gemini'),
    acpEntry('kimi', 'Kimi', { tier: 'other', description: 'Moonshot agent' }),
    acpEntry('opencode', 'OpenCode'),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('OpenCode')).toBeTruthy());
  const names = () =>
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(names()).toEqual(['Codex', 'Claude Code', 'Gemini', 'OpenCode']);
  const trigger = screen.getByRole('button', { name: 'Show 2 more agents' });
  await user.click(trigger);
  const dialog = within(screen.getByRole('dialog', { name: 'Browse agents' }));
  const search = dialog.getByRole('searchbox', { name: 'Search agents' });
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(dialog.getByText('Zed Agent')).toBeTruthy();
  expect(dialog.getByText('Kimi')).toBeTruthy();
  await user.type(search, ' MOONSHOT ');
  expect(dialog.queryByText('Zed Agent')).toBeNull();
  expect(dialog.getByText('Kimi')).toBeTruthy();
  await user.clear(search);
  await user.type(search, 'missing');
  expect(dialog.getByText('No agents match your search.')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Kimi')).toBeNull();
  expect(names()).toEqual(['Codex', 'Claude Code', 'Gemini', 'OpenCode']);
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('keeps an agent’s connector open in the dialog after installing it', async () => {
  const entries = [acpEntry('gemini', 'Gemini', { tier: 'other' })];
  const { connectAgent } = setUpAcp(entries, {
    prepare: async (_id, report) => {
      entries[0] = acpEntry('gemini', 'Gemini', {
        tier: 'other',
        installed: 'crystal',
        signIn: 'not-signed-in',
        signInMethods: [...GEMINI_METHODS],
      });
      report({ phase: 'ready' });
    },
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Show 1 more agent' }),
  );
  const dialog = within(screen.getByRole('dialog', { name: 'Browse agents' }));
  await user.click(dialog.getByText('Install'));
  const signIn = await dialog.findByRole('button', {
    name: 'Sign in with Google',
  });
  await user.click(signIn);
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  await user.click(dialog.getByRole('button', { name: 'Close' }));
  expect(
    within(screen.getByRole('region', { name: 'Integrated agents' })).getByText(
      'Gemini',
    ),
  ).toBeTruthy();
});

it('waits for the Install button before preparing an agent in the catalog dialog', async () => {
  const { prepareAgent } = setUpAcp([
    acpEntry('cline', 'Cline', { tier: 'other' }),
  ]);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Show 1 more agent' }),
  );
  const dialog = within(screen.getByRole('dialog', { name: 'Browse agents' }));
  await user.type(dialog.getByRole('searchbox'), 'cline');
  await user.click(dialog.getByText('Cline'));
  expect(prepareAgent).not.toHaveBeenCalled();
  expect(dialog.queryByRole('progressbar')).toBeNull();

  dialog.getByRole('button', { name: 'Install' }).focus();
  await user.keyboard('{Enter}');
  expect(prepareAgent).toHaveBeenCalledExactlyOnceWith(
    'acp:cline',
    expect.any(Function),
  );
});

it('leads with the user’s own agents, a signed-out one outside Popular included, without Show more', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini'),
    acpEntry('qwen', 'Qwen', {
      tier: 'other',
      installed: 'user',
      signIn: 'not-signed-in',
      everSignedIn: true,
    }),
    acpEntry('kimi', 'Kimi', { tier: 'other' }),
  ]);
  await waitFor(() => expect(screen.getByText('Qwen')).toBeTruthy());
  expect(
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
  ).toEqual(['Qwen', 'Codex', 'Claude Code', 'Gemini']);
  expect(
    screen.getByRole('button', { name: 'Show 1 more agent' }),
  ).toBeTruthy();
});

it('lists no ACP agent when the host cannot prepare or connect them', async () => {
  setUpAcp([acpEntry('gemini', 'Gemini')], { withAgentHost: false });
  await waitFor(() =>
    expect(screen.getAllByText('Setup needed').length).toBeGreaterThan(0),
  );
  expect(screen.queryByText('Gemini')).toBeNull();
});

it('refreshes the agent catalog and the models once an ACP agent connects', async () => {
  const { discover, catalogCalls } = setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      signInMethods: [...GEMINI_METHODS],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('Gemini')).toBeTruthy());
  const row = within(rowOf('Gemini'));
  await user.click(primaryOf('Gemini'));
  const models = discover.mock.calls.length;
  const catalogs = catalogCalls.mock.calls.length;
  await user.click(row.getByRole('button', { name: 'Sign in with Google' }));
  await waitFor(() =>
    expect(discover.mock.calls.length).toBeGreaterThan(models),
  );
  await waitFor(() =>
    expect(catalogCalls.mock.calls.length).toBeGreaterThan(catalogs),
  );
});

it('shows an agent with an API-key method Direct API and the key field, with no terminal line', async () => {
  setUpAcp([
    acpEntry('opencode', 'OpenCode', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      loginCommand: 'opencode acp --login',
      signInMethods: [
        { id: 'terminal', name: 'Terminal', kind: 'terminal' },
        { id: 'key', name: 'API key', kind: 'api-key' },
      ],
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() => expect(screen.getByText('OpenCode')).toBeTruthy());
  const row = within(rowOf('OpenCode'));
  await user.click(primaryOf('OpenCode'));
  expect(
    (row.getByRole('radio', { name: 'Direct API' }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect(row.getByLabelText('OpenCode API key')).toBeTruthy();
  expect(screen.queryByText('opencode acp --login')).toBeNull();
});

it('ends the agents list without a trailing rule, unlike External MCP agents', async () => {
  setUpAcp([acpEntry('kimi', 'Kimi', { tier: 'other' })]);
  const button = await screen.findByRole('button', {
    name: 'Show 1 more agent',
  });
  expect(button.className).not.toContain('border-b');
});

it('lets the left block of a row shrink so a long description truncates on one line', async () => {
  setUpAcp([acpEntry('gemini', 'Gemini', { description: 'x '.repeat(200) })]);
  await waitFor(() => expect(screen.getByText('Gemini')).toBeTruthy());
  const left = screen.getByText('Gemini').parentElement!.parentElement!;
  expect(left.className).toContain('min-w-0');
  expect(left.className).toContain('flex-1');
  expect(left.className).not.toContain('flex-wrap');
  expect(screen.getByText(/^x x/).className).toContain('truncate');
  const row = left.parentElement!;
  expect(row.className).not.toContain('flex-wrap');
  // Native rows keep the same structure.
  const codex = screen.getByText('Codex').parentElement!.parentElement!;
  expect(codex.className).toContain('flex-1');
});
