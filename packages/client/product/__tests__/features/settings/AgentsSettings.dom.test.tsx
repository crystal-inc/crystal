import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OverlayProvider } from '@repo/ui-kit/overlays';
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
import { useDeviceAgentPreferences } from '@/features/ai-agent/core/stores/deviceAgentPreferences';
import { AgentsSettings } from '@/features/settings/AgentsSettings';
import { UserMcpServersSettings } from '@/features/settings/UserMcpServersSettings';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createAgentMetadataQueries } from '@/features/agent/queries/agentMetadataQueries';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';

vi.mock('@/features/ai-agent/ui/AgentMark', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/ai-agent/ui/AgentMark')>();
  return {
    AgentMark: (props: React.ComponentProps<typeof actual.AgentMark>) => (
      <span data-agent-mark={props.agentId}>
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
  useDeviceAgentPreferences.setState({ disabledAgents: [] });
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
        <OverlayProvider>
          <AgentsSettings />
          <UserMcpServersSettings />
        </OverlayProvider>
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
  await waitFor(() => expect(screen.getAllByText('Set up')).toHaveLength(2));
  const codex = rowOf('Codex');
  expect(within(codex).queryByRole('switch')).toBeNull();
  expect(
    within(codex).queryByRole('button', { name: 'Manage Codex' }),
  ).toBeNull();
  await user.click(within(codex).getByRole('button', { name: 'Set up Codex' }));
  const rowStatus = /^(Installed|Checking…|Set up)$/;
  await waitFor(() => expect(within(codex).queryByText(rowStatus)).toBeNull());
  expect(connectProvider).not.toHaveBeenCalled();
  expect(connectorOpen('Codex')).toBe(false);
  expect(switchOf('Codex').getAttribute('aria-checked')).toBe('true');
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
        for (const token of ['--dashboard-raised', '--app-card-shadow'])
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

  const claude = rowOf('Claude Code');
  expect(within(claude).getByText('Set up')).toBeTruthy();
  await selectConnection(user, 'Claude Code');
  await waitFor(() => expect(prepareProvider).toHaveBeenCalledTimes(2));
  expect(prepareProvider.mock.calls[1]?.[0]).toBe('claude');
  await user.click(
    connectionOf('Claude Code').getByRole('button', {
      name: 'Connect with subscription',
    }),
  );
  await waitFor(() => expect(within(claude).queryByText(rowStatus)).toBeNull());
  expect(discover).toHaveBeenCalledTimes(4);
  expect(connectProvider.mock.calls[0]?.[1]).toEqual({
    action: 'start',
    method: 'subscription',
  });
  await waitFor(() => expect(connectionDialog('Claude Code')).toBeNull());
  discover.mockResolvedValueOnce({
    models: [],
    diagnostics: [
      { code: 'agent.device-disconnected', message: 'Helper unavailable' },
    ],
  });
  await act(() => queries.invalidateModels());
  await waitFor(() => expect(screen.getAllByText('Set up')).toHaveLength(2));
  expect(screen.queryByText('Not connected')).toBeNull();
});

it('keeps the previous controls during background model discovery', async () => {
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
    const setup = await claudeRow.findByRole('button', {
      name: 'Set up Claude Code',
    });
    const calls = discover.mock.calls.length;
    refresh = true;
    void queries.invalidateModels();
    await waitFor(() =>
      expect(discover.mock.calls.length).toBeGreaterThan(calls),
    );
    expect(claudeRow.queryByRole('status')).toBeNull();
    expect(claudeRow.getByRole('button', { name: 'Set up Claude Code' })).toBe(
      setup,
    );
    expect(codex.queryByRole('status')).toBeNull();
    await act(async () => finishClaude());
    expect(await claudeRow.findByRole('switch')).toBeTruthy();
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
  mcp?: Pick<
    LocalAiHost,
    'userMcpServers' | 'connectUserMcp' | 'userMcpPreferences'
  >;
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
  for (const { name } of mcpServers) {
    const heading = region.getByRole('heading', { name });
    expect(
      heading.parentElement?.parentElement?.querySelector('svg, img'),
    ).toBeNull();
  }
  const statuses = region.getAllByRole('status', { name: 'Installed' });
  expect(statuses).toHaveLength(2);
  for (const status of statuses)
    expect(status.querySelector('svg')).toBeTruthy();
  const setupNeeded = region.getByRole('button', {
    name: 'Setup needed for notion',
  });
  const signedOut = region.getByRole('button', {
    name: 'Setup needed for figma',
  });
  expect(setupNeeded.querySelector('svg')).toBeTruthy();
  expect(signedOut.querySelector('svg')).toBeTruthy();
  expect(region.queryByText('Installed')).toBeNull();
  expect(region.queryByText('Setup needed')).toBeNull();
  expect(
    document.getElementById(signedOut.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toBe('Sign in again to reconnect this MCP server.');
  await user.click(setupNeeded);
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toBe('This MCP server requires sign-in.');
  await user.click(setupNeeded);
  expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
  expect(region.getByRole('button', { name: 'Set up notion' })).toBeTruthy();
  expect(region.getByRole('button', { name: 'Set up figma' })).toBeTruthy();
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
  await user.click(region.getByRole('button', { name: 'Manage github' }));
  await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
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
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let state: UserMcpServer['state'] = 'setup-needed';
  const connectUserMcp = vi.fn<NonNullable<LocalAiHost['connectUserMcp']>>(
    async () => {
      await pending;
      state = 'ready';
      return 'connected';
    },
  );
  setUpSignedOut({
    mcp: {
      userMcpServers: async () => ({
        servers: [{ ...mcpServers[1], state }, mcpServers[3]],
      }),
      userMcpPreferences: async () => ({ disabledIds: [] }),
      connectUserMcp,
    },
  });
  const region = within(
    await screen.findByRole('region', { name: 'Your MCP servers' }),
  );
  const user = userEvent.setup();
  await region.findByRole('switch', { name: 'Enable github' });
  expect(region.queryByRole('switch', { name: 'Enable notion' })).toBeNull();
  const setup = region.getByRole<HTMLButtonElement>('button', {
    name: 'Set up notion',
  });
  const warning = region
    .getByRole('button', { name: 'Setup needed for notion' })
    .querySelector('svg')!;
  await user.click(setup);
  const spinner = region
    .getByRole('status', { name: 'Connecting…' })
    .querySelector('svg')!;
  expect(spinner.classList.contains('animate-spin')).toBe(true);
  expect(spinner.getAttribute('width')).toBe(warning.getAttribute('width'));
  expect(spinner.getAttribute('height')).toBe(warning.getAttribute('height'));
  expect(setup.disabled).toBe(true);
  await act(async () => finish());
  expect(
    await region.findByRole('switch', { name: 'Enable notion', checked: true }),
  ).toBeTruthy();
  expect(connectUserMcp).toHaveBeenCalledExactlyOnceWith(
    'a2',
    expect.any(AbortSignal),
  );
});

it('explains a failed MCP sign-in on the setup icon', async () => {
  const connectUserMcp = vi.fn(async () => 'failed' as const);
  setUpSignedOut({
    mcp: {
      userMcpServers: async () => ({ servers: [mcpServers[1]] }),
      connectUserMcp,
    },
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Set up notion' }),
  );
  const status = await screen.findByRole('button', {
    name: 'Setup needed for notion',
  });
  await user.click(status);
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toBe('Couldn’t connect to this MCP server. Try again.');
});

it('hides the MCP group when the helper returns no servers', async () => {
  const userMcpServers = vi.fn(async () => ({ servers: [] }));
  setUpSignedOut({ mcp: { userMcpServers } });
  await waitFor(() => expect(userMcpServers).toHaveBeenCalled());
  expect(screen.queryByRole('region', { name: 'Your MCP servers' })).toBeNull();
});

it('toggles a local MCP server through the helper and leaves the other server enabled', async () => {
  let disabledIds = ['a4'];
  const userMcpPreferences = vi.fn<
    NonNullable<LocalAiHost['userMcpPreferences']>
  >(async (change) => {
    if (change) disabledIds = change.enabled ? [] : [change.serverId];
    return { disabledIds };
  });
  setUpSignedOut({
    mcp: {
      userMcpServers: async () => ({ servers: mcpServers }),
      userMcpPreferences,
    },
  });
  const user = userEvent.setup();
  const github = await screen.findByRole('switch', {
    name: 'Enable github',
    checked: false,
  });
  expect(
    screen.getByRole('status', { name: 'Disabled' }).querySelector('svg'),
  ).toBeTruthy();
  await user.click(github);
  await screen.findByRole('switch', { name: 'Enable github', checked: true });
  expect(screen.queryByRole('status', { name: 'Disabled' })).toBeNull();
  expect(userMcpPreferences).toHaveBeenLastCalledWith({
    serverId: 'a4',
    enabled: true,
  });
  await user.click(github);
  await screen.findByRole('switch', { name: 'Enable github', checked: false });
  expect(userMcpPreferences).toHaveBeenLastCalledWith({
    serverId: 'a4',
    enabled: false,
  });
  expect(
    screen.getByRole('switch', { name: 'Enable linear', checked: true }),
  ).toBeTruthy();
});

const rowOf = (name: string) => {
  const row = screen.getByText(name).closest<HTMLElement>('[data-agent-row]');
  if (!row) throw new Error(`Missing ${name} connector`);
  return row;
};
const manageOf = (name: string) =>
  within(rowOf(name)).getByRole('button', { name: `Manage ${name}` });
const switchOf = (name: string) =>
  within(rowOf(name)).getByRole<HTMLButtonElement>('switch', {
    name: `Enable ${name}`,
  });
const connectionDialog = (name: string) =>
  screen.queryByRole('dialog', { name: `Connect ${name}` });
const connectorOpen = (name: string) => !!connectionDialog(name);
const connectionOf = (name: string) =>
  within(screen.getByRole('dialog', { name: `Connect ${name}` }));

async function closeConnection(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(connectionOf(name).getByRole('button', { name: 'Close' }));
}

async function selectConnection(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  const setup = within(rowOf(name)).queryByRole('button', {
    name: `Set up ${name}`,
  });
  if (setup) {
    await user.click(setup);
    return;
  }
  await user.click(manageOf(name));
  await user.click(screen.getByRole('menuitem', { name: 'Change connection' }));
}

it('keeps a disabled agent listed and can re-enable it with its switch', async () => {
  setUpSignedOut({ ready: ['codex'] });
  const user = userEvent.setup();
  await screen.findByRole('switch', { name: 'Enable Codex', checked: true });
  await user.click(switchOf('Codex'));
  expect(switchOf('Codex').getAttribute('aria-checked')).toBe('false');
  expect(within(rowOf('Codex')).getByText('Disabled')).toBeTruthy();
  expect(useDeviceAgentPreferences.getState().disabledAgents).toEqual([
    'codex',
  ]);
  await user.click(switchOf('Codex'));
  expect(switchOf('Codex').getAttribute('aria-checked')).toBe('true');
  expect(useDeviceAgentPreferences.getState().disabledAgents).toEqual([]);
});
const signedOutShown = (name: string) =>
  waitFor(() => expect(within(rowOf(name)).getByText('Set up')).toBeTruthy());

it('opens the connection dialog with the last method selected and waits for confirmation', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'subscription' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  const dialog = connectionOf('Codex');
  expect(connectProvider).not.toHaveBeenCalled();
  expect(within(rowOf('Codex')).queryByRole('radio')).toBeNull();
  expect(
    dialog.getByRole('radio', { name: 'Subscription', checked: true }),
  ).toBeTruthy();
  await user.click(
    dialog.getByRole('button', { name: 'Connect with subscription' }),
  );
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  expect(connectProvider.mock.calls[0]?.[0]).toBe('codex');
  expect(connectProvider.mock.calls[0]?.[1]).toEqual({
    action: 'start',
    method: 'subscription',
  });
  await waitFor(() => expect(connectionDialog('Codex')).toBeNull());
  expect(within(rowOf('Codex')).queryByRole('status')).toBeNull();
  expect(switchOf('Codex').getAttribute('aria-checked')).toBe('true');
});

it('opens Set up with the keyboard and restores focus on Escape', async () => {
  const { connectProvider } = setUpSignedOut({});
  await signedOutShown('Codex');
  await signedOutShown('Claude Code');
  const user = userEvent.setup();
  const setup = within(rowOf('Codex')).getByRole('button', {
    name: 'Set up Codex',
  });
  setup.focus();
  await user.keyboard('{Enter}');
  expect(connectorOpen('Codex')).toBe(true);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  await waitFor(() => expect(document.activeElement).toBe(setup));
  within(rowOf('Claude Code'))
    .getByRole('button', { name: 'Set up Claude Code' })
    .focus();
  await user.keyboard('{Enter}');
  expect(connectorOpen('Claude Code')).toBe(true);
  expect(connectProvider).not.toHaveBeenCalled();
});

it('shows a failed sign-in in the dialog and keeps the selected method', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'subscription' } },
    phases: { codex: 'throws' },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  const dialog = connectionOf('Codex');
  await user.click(
    dialog.getByRole('button', { name: 'Connect with subscription' }),
  );
  expect(await dialog.findByText(/Couldn’t connect Codex/)).toBeTruthy();
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(
    dialog.getByRole('radio', { name: 'Subscription', checked: true }),
  ).toBeTruthy();
});

it('opens with Direct API chosen for an agent last signed in with a key', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'api' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  expect(
    (
      connectionOf('Codex').getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(connectProvider).not.toHaveBeenCalled();
});

it('leaves the row as it was when sign-in ends without connecting', async () => {
  const { connectProvider } = setUpSignedOut({
    phases: { codex: 'cancelled' },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  const dialog = connectionOf('Codex');
  await user.click(
    dialog.getByRole('button', { name: 'Connect with subscription' }),
  );
  expect(await dialog.findByText(/sign-in ended/)).toBeTruthy();
  await closeConnection(user, 'Codex');
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(connectorOpen('Codex')).toBe(false);
  expect(
    within(rowOf('Codex')).getByRole('button', { name: 'Set up Codex' }),
  ).toBeTruthy();
});

it('aborts pending sign-in when the dialog closes before opening another agent', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { claude: 'hangs' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await signedOutShown('Claude Code');
  await selectConnection(user, 'Claude Code');
  await user.click(
    connectionOf('Claude Code').getByRole('button', {
      name: 'Connect with subscription',
    }),
  );
  await waitFor(() => expect(connectProvider).toHaveBeenCalledTimes(1));
  const signal = connectProvider.mock.calls[0]?.[2];
  await closeConnection(user, 'Claude Code');
  expect(signal?.aborted).toBe(true);
  await selectConnection(user, 'Codex');
  expect(connectorOpen('Codex')).toBe(true);
  expect(connectorOpen('Claude Code')).toBe(false);
  expect(connectProvider).toHaveBeenCalledTimes(1);
});

it('disables the confirmation while sign-in is pending', async () => {
  const { connectProvider } = setUpSignedOut({ phases: { codex: 'hangs' } });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  const dialog = connectionOf('Codex');
  const submit = dialog.getByRole<HTMLButtonElement>('button', {
    name: 'Connect with subscription',
  });
  await user.click(submit);
  expect(await dialog.findByText('Starting Codex sign-in…')).toBeTruthy();
  expect(submit.disabled).toBe(true);
  expect(within(rowOf('Codex')).queryByRole('switch')).toBeNull();
  await user.click(submit);
  expect(connectProvider).toHaveBeenCalledTimes(1);
  expect(connectorOpen('Codex')).toBe(true);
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
  expect(screen.queryByText('Set up')).toBeNull();
  await act(async () => answer());
  await signedOutShown('Codex');
  expect(connectProvider).not.toHaveBeenCalled();
});

it('shows descriptions and the shared marks for both native agents', async () => {
  setUpSignedOut({});
  await signedOutShown('Codex');
  const mark = rowOf('Codex').querySelector('[data-agent-mark]');
  expect(mark?.getAttribute('data-agent-mark')).toBe('codex');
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
  ).toBe('claude');
});

it('shows terminal-only instructions inside the same connection dialog', async () => {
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
    within(row).getByRole('button', { name: 'Set up Codex' }),
  ).toBeTruthy();
  expect(screen.queryByText('codex login')).toBeNull();
  await selectConnection(userEvent.setup(), 'Codex');
  const dialog = connectionOf('Codex');
  expect(dialog.getByText('codex login')).toBeTruthy();
  expect(dialog.getByRole('button', { name: 'Copy command' })).toBeTruthy();
  expect(dialog.queryByRole('radio')).toBeNull();
});

it('closes the dialog without connecting', async () => {
  const { connectProvider } = setUpSignedOut({
    entries: { codex: { lastSignInMethod: 'api' } },
  });
  const user = userEvent.setup();
  await signedOutShown('Codex');
  await selectConnection(user, 'Codex');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  await closeConnection(user, 'Codex');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  expect(connectProvider).not.toHaveBeenCalled();
});

it('keeps a hand-picked method after closing and reopening a ready agent’s dialog', async () => {
  setUpSignedOut({ ready: ['codex'] });
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Codex')).queryByRole('status')).toBeNull(),
  );
  await selectConnection(user, 'Codex');
  await user.click(
    connectionOf('Codex').getByRole('radio', { name: 'Direct API' }),
  );
  await closeConnection(user, 'Codex');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(false));
  await selectConnection(user, 'Codex');
  await waitFor(() => expect(connectorOpen('Codex')).toBe(true));
  expect(
    (
      connectionOf('Codex').getByRole('radio', {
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
    catalog?: () => Promise<void>;
  } = {},
) {
  const discover = vi.fn(async (): Promise<AgentModelCatalog> => ({
    models: [],
    diagnostics: [],
  }));
  const catalogCalls = vi.fn();
  const signedIn = new Set<string>();
  const prepareAgent = vi.fn<NonNullable<LocalAiHost['prepareAgent']>>(
    options.prepare ?? (async (_id, report) => report({ phase: 'ready' })),
  );
  const connectAgent = vi.fn<NonNullable<LocalAiHost['connectAgent']>>(
    async (id, _method, signal) => {
      if (options.phase === 'hangs')
        return new Promise((resolve) =>
          signal.addEventListener('abort', () =>
            resolve({ phase: 'cancelled' }),
          ),
        );
      if (options.phase === 'not-signed-in') return { phase: 'not-signed-in' };
      signedIn.add(id);
      return { phase: 'connected' };
    },
  );
  getClientHost().localAi = {
    prepareProvider: async (_provider, report) => report({ phase: 'ready' }),
    connectProvider: async () => ({ phase: 'cancelled' }),
    ...(options.withAgentHost === false ? {} : { prepareAgent, connectAgent }),
    agentCatalog: async (): Promise<AgentCatalog> => {
      catalogCalls();
      await options.catalog?.();
      return {
        registry: 'current',
        agents: [
          {
            id: 'codex',
            displayName: 'codex',
            tier: 'popular',
            installed: 'crystal',
          },
          {
            id: 'claude',
            displayName: 'claude',
            tier: 'popular',
            installed: 'crystal',
          },
          ...entries.map((entry) =>
            signedIn.has(entry.id)
              ? { ...entry, signIn: 'signed-in', everSignedIn: true }
              : entry,
          ),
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
  await user.click(await screen.findByRole('button', { name: 'Add agents' }));
  const install = await screen.findByRole('button', { name: 'Install' });
  const row = within(install.parentElement!.parentElement!);
  expect(row.queryByText('Set up')).toBeNull();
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
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  expect(screen.queryByText('Gemini is installed.')).toBeNull();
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
  await selectConnection(user, 'Gemini');
  const row = connectionOf('Gemini');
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
  await waitFor(() => expect(connectionDialog('Gemini')).toBeNull());
  expect(switchOf('Gemini').getAttribute('aria-checked')).toBe('true');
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
  await selectConnection(user, 'Gemini');
  const row = connectionOf('Gemini');
  await user.click(row.getByRole('radio', { name: 'Direct API' }));
  const button = row.getByRole('button', {
    name: 'Connect with API',
  }) as HTMLButtonElement;
  await user.type(row.getByLabelText('Gemini API key'), 'short');
  expect(button.disabled).toBe(true);
  await user.type(row.getByLabelText('Gemini API key'), '-and-long-enough');
  expect(button.disabled).toBe(false);
});

it('closes Cline sign-in when the refreshed row can show the connection', async () => {
  const entries = [
    acpEntry('cline', 'Cline', {
      installed: 'crystal',
      signIn: 'not-signed-in',
      signInMethods: [
        { id: 'cline', name: 'Sign in with Cline', kind: 'agent' },
        {
          id: 'chatgpt',
          name: 'Sign in with ChatGPT Subscription',
          kind: 'agent',
        },
      ],
    }),
  ];
  let releaseCatalog!: () => void;
  const pendingCatalog = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  let releaseModels!: () => void;
  const pendingModels = new Promise<void>((resolve) => {
    releaseModels = resolve;
  });
  let signedIn = false;
  const { connectAgent, catalogCalls, discover } = setUpAcp(entries, {
    catalog: async () => {
      if (signedIn) await pendingCatalog;
    },
  });
  discover.mockImplementation(async () => {
    if (signedIn) {
      await pendingModels;
      throw new Error('Model discovery network error');
    }
    return { models: [], diagnostics: [] };
  });
  connectAgent.mockImplementationOnce(async () => {
    signedIn = true;
    entries[0] = { ...entries[0]!, signIn: 'signed-in', everSignedIn: true };
    return { phase: 'connected' };
  });
  const user = userEvent.setup();
  await signedOutShown('Cline');
  await selectConnection(user, 'Cline');
  const dialog = connectionOf('Cline');
  const method = { name: 'Sign in with ChatGPT Subscription' };
  await user.click(await dialog.findByRole('radio', method));
  const catalogReads = catalogCalls.mock.calls.length;
  try {
    await user.click(dialog.getByRole('button', method));
    expect(connectAgent).toHaveBeenCalledExactlyOnceWith(
      'acp:cline',
      'chatgpt',
      expect.any(AbortSignal),
    );
    await waitFor(() =>
      expect(catalogCalls.mock.calls.length).toBeGreaterThan(catalogReads),
    );
    expect(connectionDialog('Cline')).toBeTruthy();
    expect(within(rowOf('Cline')).queryByRole('switch')).toBeNull();
    await act(async () => releaseCatalog());
    await waitFor(() => expect(connectionDialog('Cline')).toBeNull());
    expect(switchOf('Cline').getAttribute('aria-checked')).toBe('true');
  } finally {
    await act(async () => {
      releaseCatalog();
      releaseModels();
    });
  }
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Set up Codex' })
        .disabled,
    ).toBe(true),
  );
  expect(switchOf('Cline').getAttribute('aria-checked')).toBe('true');
  await user.click(manageOf('Cline'));
  expect(
    screen.getByRole('menuitem', { name: 'Change connection' }),
  ).toBeTruthy();
});

it('opens terminal-only ACP setup with the command and no sign-in form', async () => {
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
    expect(within(rowOf('OpenCode')).getByText('Set up')).toBeTruthy(),
  );
  expect(within(rowOf('OpenCode')).queryByText('Reconnect')).toBeNull();
  expect(within(rowOf('OpenCode')).queryByText('Connect')).toBeNull();
  expect(screen.queryByText('opencode acp --login')).toBeNull();
  await selectConnection(userEvent.setup(), 'OpenCode');
  expect(
    connectionOf('OpenCode').getByText('opencode acp --login'),
  ).toBeTruthy();
  expect(connectionOf('OpenCode').queryByRole('radio')).toBeNull();
});

it('uses the last ACP sign-in method after the user confirms in the dialog', async () => {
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
    expect(within(rowOf('Gemini')).getByText('Set up')).toBeTruthy(),
  );
  await selectConnection(user, 'Gemini');
  expect(connectAgent).not.toHaveBeenCalled();
  const dialog = connectionOf('Gemini');
  expect(
    dialog.getByRole('radio', { name: 'Sign in with Google', checked: true }),
  ).toBeTruthy();
  const submit = dialog.getByRole<HTMLButtonElement>('button', {
    name: 'Sign in with Google',
  });
  await user.click(submit);
  expect(await dialog.findByText('Starting Gemini sign-in…')).toBeTruthy();
  expect(within(rowOf('Gemini')).queryByRole('switch')).toBeNull();
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  expect(submit.disabled).toBe(true);
  expect(connectAgent).toHaveBeenCalledTimes(1);
});

it('opens the connection dialog with Direct API chosen for an ACP agent that used a key', async () => {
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
    expect(within(rowOf('Gemini')).getByText('Set up')).toBeTruthy(),
  );
  await selectConnection(user, 'Gemini');
  await waitFor(() => expect(connectorOpen('Gemini')).toBe(true));
  expect(
    (
      connectionOf('Gemini').getByRole('radio', {
        name: 'Direct API',
      }) as HTMLInputElement
    ).checked,
  ).toBe(true);
  expect(connectAgent).not.toHaveBeenCalled();
});

it('can refresh a connected agent without offering an empty connection dialog', async () => {
  const { catalogCalls } = setUpAcp([
    acpEntry('tool', 'Tool', { installed: 'crystal', signIn: 'signed-in' }),
  ]);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Manage Tool' }));
  expect(
    screen.queryByRole('menuitem', { name: 'Change connection' }),
  ).toBeNull();
  const catalogReads = catalogCalls.mock.calls.length;
  await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
  await waitFor(() =>
    expect(catalogCalls.mock.calls.length).toBeGreaterThan(catalogReads),
  );
});

it('opens an existing connection without preparing the agent or refreshing other agents', async () => {
  const { prepareAgent, connectAgent, catalogCalls, discover } = setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'user',
      signIn: 'signed-in',
      signInMethods: [...GEMINI_METHODS],
    }),
    acpEntry('other', 'Other', { installed: 'crystal', signIn: 'signed-in' }),
  ]);
  const user = userEvent.setup();
  const manage = await screen.findByRole('button', { name: 'Manage Gemini' });
  const catalogReads = catalogCalls.mock.calls.length;
  const modelReads = discover.mock.calls.length;
  await user.click(manage);
  await user.click(screen.getByRole('menuitem', { name: 'Change connection' }));
  const signIn = connectionOf('Gemini').getByRole('button', {
    name: 'Sign in with Google',
  });
  expect(prepareAgent).not.toHaveBeenCalled();
  expect(connectAgent).not.toHaveBeenCalled();
  expect(catalogCalls).toHaveBeenCalledTimes(catalogReads);
  expect(discover).toHaveBeenCalledTimes(modelReads);
  await user.click(signIn);
  await waitFor(() => expect(connectorOpen('Gemini')).toBe(false));
  expect(prepareAgent).not.toHaveBeenCalled();
  expect(connectAgent).toHaveBeenCalledTimes(1);
  expect(catalogCalls.mock.calls.length).toBeGreaterThan(catalogReads);
  expect(switchOf('Other').getAttribute('aria-checked')).toBe('true');
});

it('does not announce an automatic check or assume a connection before it settles', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', { installed: 'user', signIn: 'checking' }),
  ]);
  await screen.findByRole('button', { name: 'Manage Gemini' });
  const row = within(rowOf('Gemini'));
  expect(row.queryByRole('status')).toBeNull();
  expect(row.queryByRole('switch')).toBeNull();
  expect(row.queryByText('Set up')).toBeNull();
});

it('shows the spinner only on the agent refreshed from its menu', async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let refreshing = false;
  setUpAcp(
    [
      acpEntry('one', 'One', { installed: 'user', signIn: 'signed-in' }),
      acpEntry('two', 'Two', { installed: 'user', signIn: 'signed-in' }),
    ],
    {
      catalog: async () => {
        if (refreshing) await waiting;
      },
    },
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Manage One' }));
  refreshing = true;
  try {
    await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
    const status = await within(rowOf('One')).findByRole('status');
    expect(status.querySelector('svg.animate-spin')).toBeTruthy();
    expect(status.textContent).toBe('');
    expect(switchOf('One').getAttribute('aria-checked')).toBe('true');
    expect(within(rowOf('Two')).queryByRole('status')).toBeNull();
    expect(switchOf('Two').getAttribute('aria-checked')).toBe('true');
  } finally {
    await act(async () => finish());
  }
  await waitFor(() =>
    expect(within(rowOf('One')).queryByRole('status')).toBeNull(),
  );
});

it('shows the agent’s own message in its connection dialog after a failed check', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'user',
      signIn: 'failed',
      unavailableMessage: 'Gemini could not start: missing runtime.',
    }),
  ]);
  const user = userEvent.setup();
  await waitFor(() =>
    expect(within(rowOf('Gemini')).getByText('Set up')).toBeTruthy(),
  );
  expect(within(rowOf('Gemini')).queryByText(/missing runtime/)).toBeNull();
  await selectConnection(user, 'Gemini');
  expect(
    connectionOf('Gemini').getByText(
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
  await waitFor(() => expect(screen.getByText('Codex')).toBeTruthy());
  const names = () =>
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(names()).toEqual(['Codex', 'Claude Code']);
  const trigger = screen.getByRole('button', { name: 'Add agents' });
  await user.click(trigger);
  const dialog = within(screen.getByRole('dialog', { name: 'Add agents' }));
  const search = dialog.getByRole('searchbox', { name: 'Search agents' });
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(
    dialog.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
  ).toEqual(['Add agents', 'Gemini', 'OpenCode', 'Kimi', 'Zed Agent']);
  await user.type(search, ' MOONSHOT ');
  expect(dialog.queryByText('Zed Agent')).toBeNull();
  expect(dialog.getByText('Kimi')).toBeTruthy();
  await user.clear(search);
  await user.type(search, 'missing');
  expect(dialog.getByText('No agents match your search.')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Kimi')).toBeNull();
  expect(names()).toEqual(['Codex', 'Claude Code']);
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('shows completed install stages and dismisses only the connector when the catalog confirms sign-in', async () => {
  const entries = [acpEntry('tool', 'Tool', { tier: 'other' })];
  let report!: Parameters<NonNullable<LocalAiHost['prepareAgent']>>[1];
  let finish!: () => void;
  let releaseCatalog!: () => void;
  const pendingCatalog = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  const { connectAgent } = setUpAcp(entries, {
    catalog: async () => {
      if (entries[0]?.installed) await pendingCatalog;
    },
    prepare: async (_id, onProgress) => {
      report = onProgress;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      entries[0] = acpEntry('tool', 'Tool', {
        tier: 'other',
        installed: 'crystal',
        signIn: 'signed-in',
      });
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Add agents' }));
  const catalog = screen.getByRole('dialog', { name: 'Add agents' });
  await user.click(within(catalog).getByRole('button', { name: 'Install' }));
  const connector = connectionOf('Tool');
  expect(connector.getByText('0%')).toBeTruthy();
  act(() => report({ phase: 'installing' }));
  expect(connector.getByText('Installing Tool…')).toBeTruthy();
  expect(connector.getByText('25%')).toBeTruthy();
  act(() => report({ phase: 'verifying' }));
  expect(connector.getByText('50%')).toBeTruthy();
  await act(async () => finish());
  expect(await connector.findByText('75%')).toBeTruthy();
  await act(async () => releaseCatalog());
  await waitFor(() => expect(connectorOpen('Tool')).toBe(false));
  expect(screen.getByRole('dialog', { name: 'Add agents' })).toBe(catalog);
  expect(within(catalog).getByRole('switch')).toBeTruthy();
  expect(connectAgent).not.toHaveBeenCalled();
});

it('keeps the connection dialog open after installing from Add agents', async () => {
  const entries = [acpEntry('gemini', 'Gemini', { tier: 'other' })];
  let releaseCatalog!: () => void;
  const pendingCatalog = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  let installed = false;
  const { connectAgent } = setUpAcp(entries, {
    catalog: async () => {
      if (installed) await pendingCatalog;
    },
    prepare: async (_id, report) => {
      installed = true;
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
  await user.click(await screen.findByRole('button', { name: 'Add agents' }));
  const catalog = screen.getByRole('dialog', { name: 'Add agents' });
  const install = within(catalog).getByRole('button', { name: 'Install' });
  await user.click(install);
  const connector = connectionOf('Gemini');
  expect(await connector.findByText('Checking Gemini…')).toBeTruthy();
  expect(connector.queryByRole('radio')).toBeNull();
  await act(async () => releaseCatalog());
  const signIn = await connector.findByRole('button', {
    name: 'Sign in with Google',
  });
  await user.click(signIn);
  expect(connectAgent).toHaveBeenCalledWith(
    'acp:gemini',
    'oauth',
    expect.any(AbortSignal),
  );
  await waitFor(() => expect(connectorOpen('Gemini')).toBe(false));
  expect(screen.getByRole('dialog', { name: 'Add agents' })).toBe(catalog);
  await user.click(within(catalog).getByRole('button', { name: 'Close' }));
  expect(
    within(screen.getByRole('region', { name: 'Integrated agents' })).getByText(
      'Gemini',
    ),
  ).toBeTruthy();
});

it('checks an agent the user installed themselves until its sign-in methods arrive', async () => {
  const entries = [acpEntry('gemini', 'Gemini', { installed: 'user' })];
  let releaseCatalog!: () => void;
  const pendingCatalog = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  let prepared = false;
  setUpAcp(entries, {
    catalog: async () => {
      if (prepared) await pendingCatalog;
    },
    prepare: async (_id, report) => {
      prepared = true;
      entries[0] = acpEntry('gemini', 'Gemini', {
        installed: 'user',
        signIn: 'not-signed-in',
        signInMethods: [...GEMINI_METHODS],
      });
      report({ phase: 'ready' });
    },
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Set up Gemini' }),
  );
  const connector = connectionOf('Gemini');
  await waitFor(() => expect(prepared).toBe(true));
  expect(await connector.findByText('Checking Gemini…')).toBeTruthy();
  expect(connector.queryByText('No connection options available.')).toBeNull();
  await act(async () => releaseCatalog());
  expect(
    await connector.findByRole('button', { name: 'Sign in with Google' }),
  ).toBeTruthy();
});

it('waits for the Install button before preparing an agent in the catalog dialog', async () => {
  const { prepareAgent } = setUpAcp([
    acpEntry('cline', 'Cline', { tier: 'other' }),
  ]);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Add agents' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Add agents' }));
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

it('keeps installed agents that need sign-in in the list and moves uninstalled agents to Add agents', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini'),
    acpEntry('cline', 'Cline', { tier: 'other', installed: 'user' }),
    acpEntry('qwen', 'Qwen', {
      tier: 'other',
      installed: 'user',
      signIn: 'not-signed-in',
      everSignedIn: true,
    }),
    acpEntry('kimi', 'Kimi', { tier: 'other' }),
  ]);
  await waitFor(() => expect(screen.getByText('Qwen')).toBeTruthy());
  expect(within(rowOf('Cline')).getByText('Set up')).toBeTruthy();
  expect(
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
  ).toEqual(['Codex', 'Claude Code', 'Cline', 'Qwen']);
  expect(screen.getByRole('button', { name: 'Add agents' })).toBeTruthy();
});

it('lists no ACP agent when the host cannot prepare or connect them', async () => {
  setUpAcp([acpEntry('gemini', 'Gemini')], { withAgentHost: false });
  await waitFor(() =>
    expect(screen.getAllByText('Set up').length).toBeGreaterThan(0),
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
  await selectConnection(user, 'Gemini');
  const row = connectionOf('Gemini');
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
  await selectConnection(user, 'OpenCode');
  const row = connectionOf('OpenCode');
  expect(
    (row.getByRole('radio', { name: 'Direct API' }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect(row.getByLabelText('OpenCode API key')).toBeTruthy();
  expect(screen.queryByText('opencode acp --login')).toBeNull();
});

it('ends the agents list with the Add agents control', async () => {
  setUpAcp([acpEntry('kimi', 'Kimi', { tier: 'other' })]);
  const button = await screen.findByRole('button', {
    name: 'Add agents',
  });
  expect(button.className).not.toContain('border-b');
});

it('lets the left block of a row shrink so a long description truncates on one line', async () => {
  setUpAcp([
    acpEntry('gemini', 'Gemini', {
      installed: 'user',
      description: 'x '.repeat(200),
    }),
  ]);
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

it('renders one switch for a shared server and applies a mixed preference in a single mutation', async () => {
  const user = userEvent.setup();
  const server = { ...mcpServers[3], groupId: 'f1' };
  const userMcpPreferences = vi.fn<
    NonNullable<LocalAiHost['userMcpPreferences']>
  >(async (change) => ({
    disabledIds: change ? (change.enabled ? [] : ['aa', 'bb']) : ['bb'],
  }));
  setUpSignedOut({
    mcp: {
      userMcpPreferences,
      userMcpServers: async () => ({
        servers: [
          { ...server, id: 'aa', provider: 'claude' },
          { ...server, id: 'bb', provider: 'codex' },
        ],
      }),
    },
  });
  const toggle = await screen.findByRole('switch', {
    name: 'Enable github',
    checked: false,
  });
  expect(screen.getAllByRole('heading', { name: 'github' })).toHaveLength(1);
  const icons = screen.getByRole('button', { name: 'Providers for github' });
  expect(icons.querySelectorAll('svg')).toHaveLength(2);
  await user.click(icons);
  const popup = within(
    await screen.findByRole('dialog', { name: 'Providers for github' }),
  );
  expect(popup.getByText('1 of 2 enabled')).toBeTruthy();
  expect(popup.getByText('Claude Code')).toBeTruthy();
  expect(popup.getByText('Codex')).toBeTruthy();
  expect(popup.queryByRole('switch')).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(toggle);
  await screen.findByRole('switch', { name: 'Enable github', checked: true });
  await user.click(toggle);
  await screen.findByRole('switch', { name: 'Enable github', checked: false });
  expect(userMcpPreferences.mock.calls.filter(([change]) => !!change)).toEqual([
    [{ serverId: 'f1', enabled: true }],
    [{ serverId: 'f1', enabled: false }],
  ]);
});

it('does not re-enable a server disabled by its provider, even before preferences refresh', async () => {
  const user = userEvent.setup();
  const userMcpPreferences = vi.fn(async () => ({ disabledIds: [] }));
  setUpSignedOut({
    mcp: {
      userMcpPreferences,
      userMcpServers: async () => ({
        servers: [
          {
            ...mcpServers[3],
            provider: 'codex',
            disabledByProvider: true,
            state: 'unavailable',
          },
        ],
      }),
    },
  });
  const toggle = await screen.findByRole('switch', {
    name: 'Enable github',
    checked: false,
  });
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  await user.click(toggle);
  expect(userMcpPreferences).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole('button', { name: 'Disabled by provider for github' }),
  );
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toContain('Disabled in Codex');
});

it('keeps individual sign-in targets and does not group same-named servers without a matching identity', async () => {
  const user = userEvent.setup();
  const connectUserMcp = vi.fn(async () => 'connected' as const);
  setUpSignedOut({
    mcp: {
      connectUserMcp,
      userMcpServers: async () => ({
        servers: [
          { ...mcpServers[0], groupId: 'ef', provider: 'claude' },
          {
            ...mcpServers[0],
            groupId: 'ef',
            id: 'bc',
            provider: 'codex',
            state: 'signed-out',
          },
          { ...mcpServers[3], id: 'cc', provider: 'codex' },
          { ...mcpServers[3], id: 'dd', provider: 'claude' },
        ],
      }),
    },
  });
  await user.click(
    await screen.findByRole('button', { name: 'Set up linear' }),
  );
  expect(connectUserMcp).toHaveBeenCalledExactlyOnceWith(
    'bc',
    expect.any(AbortSignal),
  );
  expect(screen.getAllByRole('heading', { name: 'github' })).toHaveLength(2);
});

it.each([
  { total: 3, icons: 3, counter: '' },
  { total: 4, icons: 4, counter: '' },
  { total: 5, icons: 3, counter: '+2' },
  { total: 20, icons: 3, counter: '+17' },
])(
  'uses all four slots before reserving one for overflow with $total MCP providers',
  async ({ total, icons, counter }) => {
    setUpSignedOut({
      mcp: {
        userMcpServers: async () => ({
          servers: Array.from({ length: total }, (_, index) => ({
            ...mcpServers[3],
            id: index.toString(16),
            groupId: 'ef',
            provider: 'codex' as const,
          })),
        }),
      },
    });
    const button = await screen.findByRole('button', {
      name: 'Providers for github',
    });
    expect(button.querySelectorAll('svg')).toHaveLength(icons);
    expect(button.textContent).toBe(counter);
  },
);
