import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  McpClientStatus,
  McpSetupChoice,
  McpSetupClient,
  ObservedMcpClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import { getClientHost } from '@/platform';
import { McpSettings } from '@/features/settings/McpSettings';
import { UserMcpServersSettings } from '@/features/settings/UserMcpServersSettings';

const host = getClientHost();
const previousMcp = host.mcp;
const previousLocalAi = host.localAi;
afterEach(() => {
  cleanup();
  host.mcp = previousMcp;
  host.localAi = previousLocalAi;
});

it('keeps setup for a confirmed sign-in and refreshes an unavailable server', async () => {
  const user = userEvent.setup();
  const userMcpServers = vi.fn(
    async (_signal?: AbortSignal, refresh?: boolean) => ({
      servers: [
        {
          id: 'a',
          name: 'Search',
          host: 'search.example.test',
          transport: 'remote' as const,
          state: refresh ? ('ready' as const) : ('unavailable' as const),
        },
        {
          id: 'b',
          name: 'Archive',
          host: 'archive.example.test',
          transport: 'remote' as const,
          state: 'setup-needed' as const,
        },
      ],
    }),
  );
  host.localAi = {
    ...previousLocalAi!,
    prepareProvider: vi.fn(),
    connectProvider: vi.fn(),
    connectUserMcp: vi.fn(),
    userMcpServers,
  };
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <UserMcpServersSettings />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole('button', { name: 'Unavailable for Search' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Set up Search' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Set up Archive' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Manage Search' }));
  await user.click(screen.getByRole('menuitem', { name: 'Refresh status' }));
  await screen.findByRole('status', { name: 'Installed' });
  expect(userMcpServers).toHaveBeenLastCalledWith(undefined, true, 'a');
});

/** Claude Code to add, Codex already added, and two less known apps behind "more". */
function deviceHost(observed: readonly ObservedMcpClient[] = []) {
  const statuses = new Map<McpSetupClient, McpClientStatus['status']>([
    ['codex', 'configured'],
  ]);
  const clientSetup = {
    state: vi.fn(async () => ({ offered: true, choice: null })),
    inspect: vi.fn(async () => ({
      entry: {
        name: 'crystal',
        url: 'http://127.0.0.1:23589/mcp',
        command:
          '/Applications/Crystal.app/Contents/Resources/local-ai/bin/node',
        args: ['mcp.mjs', '--stdio'],
      },
      clients: [
        {
          client: 'claude-code' as const,
          installed: true,
          status: statuses.get('claude-code') ?? 'absent',
          via: [],
        },
        {
          client: 'codex' as const,
          installed: true,
          status: statuses.get('codex') ?? 'absent',
          via: [],
        },
        {
          client: 'vscode' as const,
          installed: false,
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'windsurf' as const,
          manual: {
            path: '~/.codeium/windsurf/mcp_config.json',
            text: '{"mcpServers":{"crystal":{"serverUrl":"http://127.0.0.1:23589/mcp"}}}',
          },
          installed: true,
          status: 'outdated' as const,
          via: [],
        },
        {
          client: 'zed' as const,
          installed: true,
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'goose' as const,
          installed: true,
          status: statuses.get('goose') ?? 'absent',
          via: [],
        },
      ],
    })),
    observedClients: vi.fn(async () => observed),
    apply: vi.fn(async (choice: McpSetupChoice) =>
      choice.mode === 'automatic'
        ? choice.clients.map((client) => {
            statuses.set(client, 'configured');
            return { client, status: 'configured' as const };
          })
        : [],
    ),
    disconnect: vi.fn(async (client: McpSetupClient) => {
      statuses.set(client, 'absent');
    }),
  };
  host.mcp = { relayOrigin: 'http://127.0.0.1:23589', clientSetup };
  return clientSetup;
}

it('shows newly observed external clients in the existing list without adding catalog duplicates', async () => {
  const user = userEvent.setup();
  deviceHost([
    { name: 'codex-cli', title: 'Codex' },
    { name: 'codex-mcp-client', title: 'Codex' },
    { name: 'windsurf-client', title: 'Windsurf' },
    { name: 'gemini-cli-mcp-client', title: 'Gemini CLI' },
    { name: 'claude-code', title: 'Claude Code' },
    { name: 'not-codex', title: 'Codex' },
    {
      name: 'Example Client',
      title: 'Example',
      description: 'Custom MCP client',
    },
    { name: 'Bare Client' },
  ]);
  renderSettings();
  const apps = within(
    await screen.findByRole('group', { name: 'Agent apps on this computer' }),
  );
  expect(await apps.findByRole('heading', { name: 'Example' })).toBeTruthy();
  expect(apps.getByText('Custom MCP client')).toBeTruthy();
  expect(
    apps
      .getByRole('heading', { name: 'Bare Client' })
      .parentElement?.querySelector('p'),
  ).toBeNull();
  expect(apps.getAllByRole('heading', { name: 'Codex' })).toHaveLength(2);
  expect(apps.getAllByRole('heading', { name: 'Windsurf' })).toHaveLength(1);
  expect(apps.getByRole('heading', { name: 'Gemini CLI' })).toBeTruthy();
  expect(apps.getByRole('heading', { name: 'Claude Code' })).toBeTruthy();
  expect(apps.queryByRole('button', { name: 'Manage Claude Code' })).toBeNull();
  expect(apps.queryByRole('button', { name: 'Manage Example' })).toBeNull();
  await user.click(apps.getByRole('button', { name: 'Add external agents' }));
  const catalog = within(
    screen.getByRole('dialog', { name: 'Add external agents' }),
  );
  expect(catalog.queryByRole('heading', { name: 'Example' })).toBeNull();
});

it('shows observations when the local configuration inspection fails', async () => {
  const clientSetup = deviceHost([
    { name: 'claude-code', title: 'Claude Code' },
  ]);
  clientSetup.inspect.mockRejectedValue(new Error('inspection unavailable'));
  renderSettings();
  expect(
    await screen.findByRole('heading', { name: 'Claude Code' }),
  ).toBeTruthy();
  expect(
    await screen.findByText('Couldn’t look for agent apps on this computer.'),
  ).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Manage Claude Code' }),
  ).toBeNull();
});

it('disconnects one external agent from its menu and moves it back to Add external agents', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost([
    { name: 'codex-cli', title: 'Codex' },
    { name: 'custom-client', title: 'Custom Client' },
  ]);
  clientSetup.disconnect.mockRejectedValueOnce(
    new Error('configuration file changed'),
  );
  renderSettings();
  const apps = within(
    await screen.findByRole('group', { name: 'Agent apps on this computer' }),
  );
  expect(
    await apps.findByRole('heading', { name: 'Custom Client' }),
  ).toBeTruthy();
  const manage = apps.getByRole('button', { name: 'Manage Codex' });

  await user.click(manage);
  await user.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
  await user.click(
    await apps.findByRole('button', { name: 'Setup needed for Codex' }),
  );
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toBe('Couldn’t disconnect Crystal from Codex.');
  await waitFor(() =>
    expect((manage as HTMLButtonElement).disabled).toBe(false),
  );
  expect(apps.getByRole('heading', { name: 'Codex' })).toBeTruthy();

  clientSetup.observedClients.mockRejectedValue(new Error('relay unavailable'));
  await user.click(manage);
  await user.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
  await waitFor(() =>
    expect(apps.queryByRole('heading', { name: 'Codex' })).toBeNull(),
  );
  expect(clientSetup.disconnect.mock.calls).toEqual([['codex'], ['codex']]);
  expect(apps.getByRole('heading', { name: 'Windsurf' })).toBeTruthy();
  expect(apps.getByRole('heading', { name: 'Custom Client' })).toBeTruthy();
  await user.click(apps.getByRole('button', { name: 'Add external agents' }));
  const dialog = within(
    screen.getByRole('dialog', { name: 'Add external agents' }),
  );
  expect(dialog.getByRole('button', { name: 'Add for Codex' })).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Manage Codex' }));
  expect(screen.queryByRole('menuitem', { name: 'Disconnect' })).toBeNull();
});

it('shows connection errors inside the open external agent catalog', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  clientSetup.disconnect.mockRejectedValueOnce(
    new Error('configuration file changed'),
  );
  renderSettings();
  await user.click(
    await screen.findByRole('button', { name: 'Add external agents' }),
  );
  const dialog = within(
    screen.getByRole('dialog', { name: 'Add external agents' }),
  );
  await user.click(dialog.getByRole('button', { name: 'Add for Goose' }));
  const manage = dialog.getByRole<HTMLButtonElement>('button', {
    name: 'Manage Goose',
  });
  await waitFor(() => expect(manage.disabled).toBe(false));
  await user.click(manage);
  await user.click(screen.getByRole('menuitem', { name: 'Disconnect' }));
  await user.click(
    await dialog.findByRole('button', { name: 'Setup needed for Goose' }),
  );
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toBe('Couldn’t disconnect Crystal from Goose.');
});

it('uses a fresh inspection even when Add previously returned configured', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  const before = await clientSetup.inspect();
  const { client } = renderSettings();
  await user.click(
    await screen.findByRole('button', { name: 'Add external agents' }),
  );
  const dialog = within(
    screen.getByRole('dialog', { name: 'Add external agents' }),
  );
  await user.click(dialog.getByRole('button', { name: 'Add for Claude Code' }));
  await dialog.findByRole('status', { name: 'Installed' });
  clientSetup.inspect.mockResolvedValue(before);
  await act(() =>
    client.invalidateQueries({
      queryKey: ['device-agent-setup', 'clients'],
      exact: true,
    }),
  );
  expect(
    await dialog.findByRole('button', { name: 'Add for Claude Code' }),
  ).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Manage Claude Code' }));
  expect(screen.queryByRole('menuitem', { name: 'Disconnect' })).toBeNull();
});

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    ...render(
      <QueryClientProvider client={client}>
        <McpSettings />
      </QueryClientProvider>,
    ),
    client,
  };
}

it('lists installed connections and offers other apps in a searchable, popularity ordered dialog', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  const apps = await screen.findByRole('group', {
    name: 'Agent apps on this computer',
  });
  expect(within(apps).queryByText('Claude Code')).toBeNull();
  expect(within(apps).queryByText('Zed')).toBeNull();
  expect(
    within(apps)
      .getByRole('status', { name: 'Installed' })
      .querySelector('svg'),
  ).toBeTruthy();
  expect(
    within(apps)
      .getByRole('button', { name: 'Setup needed for Windsurf' })
      .querySelector('svg'),
  ).toBeTruthy();
  expect(within(apps).queryByText('Installed')).toBeNull();
  expect(within(apps).queryByText('Setup needed')).toBeNull();
  const add = screen.getByRole('button', { name: 'Add external agents' });
  await user.click(add);
  const dialogElement = screen.getByRole('dialog', {
    name: 'Add external agents',
  });
  expect(
    dialogElement
      .querySelector('.dashboard-surface')
      ?.classList.contains('w-[400px]'),
  ).toBe(true);
  const dialog = within(dialogElement);
  expect(
    dialog
      .getAllByRole('heading', { level: 2 })
      .map((node) => node.textContent),
  ).toEqual(['Add external agents', 'Claude Code', 'Goose', 'Zed', 'Other']);
  await user.type(dialog.getByRole('searchbox'), 'Zed');
  expect(dialog.getByRole('button', { name: 'Add for Zed' }).textContent).toBe(
    'Add',
  );
  expect(dialog.queryByRole('button', { name: 'Add for Goose' })).toBeNull();
  expect(dialog.queryByRole('checkbox')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /^Add to \d+ apps?$/ }),
  ).toBeNull();
  await user.clear(dialog.getByRole('searchbox'));
  await user.type(dialog.getByRole('searchbox'), 'unlisted agent');
  expect(dialog.getByText('No agents match your search.')).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Set up manually' }));
  const manual = within(
    screen.getByRole('dialog', { name: 'Set up manually' }),
  );
  expect(manual.queryByRole('tablist')).toBeNull();
  expect(manual.getByRole('heading', { name: 'Other' })).toBeTruthy();
  expect(manual.getByText('Add to your app’s MCP config')).toBeTruthy();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(add));
  expect(clientSetup.apply).not.toHaveBeenCalled();
});

it('returns from manual setup to the filtered external catalog for an app or Other', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  const browse = await screen.findByRole('button', {
    name: 'Add external agents',
  });
  await user.click(browse);
  const catalog = () =>
    within(screen.getByRole('dialog', { name: 'Add external agents' }));
  await user.type(catalog().getByRole('searchbox'), 'Clau');
  for (const app of ['Claude Code', 'Other']) {
    if (app === 'Other') {
      await user.click(
        catalog().getByRole('button', { name: 'Set up manually' }),
      );
    } else {
      await user.click(
        catalog().getByRole('button', { name: 'Manage Claude Code' }),
      );
      await user.click(
        screen.getByRole('menuitem', { name: 'Set up manually' }),
      );
    }
    const detail = within(
      screen.getByRole('dialog', { name: 'Set up manually' }),
    );
    expect(detail.getByRole('heading', { name: new RegExp(app) })).toBeTruthy();
    expect(
      screen.queryByRole('dialog', { name: 'Add external agents' }),
    ).toBeNull();
    await user.click(detail.getByRole('button', { name: 'Back to apps' }));
    const search = catalog().getByRole<HTMLInputElement>('searchbox');
    expect(search.value).toBe('Clau');
    expect(catalog().queryByText('Goose')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(search));
  }
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(browse));
  expect(clientSetup.apply).not.toHaveBeenCalled();
});

it('opens the manual instructions in a dialog and returns focus to the button on close', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  const open = await screen.findByRole('button', { name: 'Set up manually' });
  await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false));
  expect(open.parentElement).toBe(
    screen.getByRole('button', { name: 'Add external agents' }).parentElement,
  );
  await user.click(open);
  const dialog = within(
    screen.getByRole('dialog', { name: 'Set up manually' }),
  );
  const apps = dialog.getByRole('tablist', { name: 'Choose an app' });
  expect(apps.getAttribute('aria-orientation')).toBe('vertical');
  expect(within(apps).getAllByRole('tab')).toHaveLength(8);
  expect(
    dialog.getByRole('tab', { name: 'Claude Code', selected: true }),
  ).toBeTruthy();
  expect(dialog.getByText(/^claude mcp add /)).toBeTruthy();
  const codex = dialog.getByRole('tab', { name: 'Codex' });
  await user.click(codex.querySelector('svg')!);
  expect(dialog.getByRole('tabpanel', { name: 'Codex' })).toBeTruthy();
  expect(dialog.getByText(/^codex mcp add /)).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Copy to clipboard' }));
  expect(await navigator.clipboard.readText()).toBe(
    'codex mcp add crystal --url http://127.0.0.1:23589/mcp',
  );
  expect(dialog.getByRole('button', { name: 'Copied' })).toBeTruthy();
  await user.click(codex);
  await user.keyboard('{End}{Enter}');
  expect(
    dialog.getByRole('tab', { name: 'Other', selected: true }),
  ).toBeTruthy();
  expect(dialog.queryByText(/^codex mcp add /)).toBeNull();
  await user.click(dialog.getByRole('button', { name: 'Copy configuration' }));
  expect(JSON.parse(await navigator.clipboard.readText())).toEqual({
    mcpServers: {
      crystal: { type: 'http', url: 'http://127.0.0.1:23589/mcp' },
    },
  });
  expect(dialog.getByText('Add to your app’s MCP config')).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(open));
  expect(clientSetup.apply).not.toHaveBeenCalled();
});

it('uses the native configuration writer’s example for a client without a CLI recipe', async () => {
  const user = userEvent.setup();
  deviceHost();
  renderSettings();
  await user.click(
    await screen.findByRole('button', { name: 'Manage Windsurf' }),
  );
  await user.click(screen.getByRole('menuitem', { name: 'Set up manually' }));
  const manual = within(
    screen.getByRole('dialog', { name: 'Set up manually' }),
  );
  expect(manual.queryByRole('tablist')).toBeNull();
  expect(manual.getByRole('heading', { name: 'Windsurf' })).toBeTruthy();
  expect(manual.queryByRole('button', { name: 'Back to apps' })).toBeNull();
  expect(
    manual.getByText('Add to ~/.codeium/windsurf/mcp_config.json'),
  ).toBeTruthy();
  expect(manual.getByText(/serverUrl/)).toBeTruthy();
});

it('offers manual setup only until an external app is connected', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  await user.click(
    await screen.findByRole('button', { name: 'Add external agents' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Manage Claude Code' }),
  );
  await user.click(screen.getByRole('menuitem', { name: 'Set up manually' }));
  const manual = within(
    screen.getByRole('dialog', { name: 'Set up manually' }),
  );
  expect(manual.queryByRole('tablist')).toBeNull();
  expect(manual.getByRole('heading', { name: 'Claude Code' })).toBeTruthy();
  expect(manual.getByText(/^claude mcp add /)).toBeTruthy();
  await user.click(manual.getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: 'Add external agents' }));
  await user.click(
    await screen.findByRole('button', {
      name: 'Add for Claude Code',
    }),
  );
  expect(clientSetup.apply).toHaveBeenCalledExactlyOnceWith({
    mode: 'automatic',
    clients: ['claude-code'],
  });
  const browse = within(
    screen.getByRole('dialog', { name: 'Add external agents' }),
  );
  await browse.findByRole('status', { name: 'Installed' });
  await user.click(
    within(
      screen.getByRole('dialog', { name: 'Add external agents' }),
    ).getByRole('button', { name: 'Close' }),
  );
  expect(
    within(
      screen.getByRole('group', { name: 'Agent apps on this computer' }),
    ).getByRole('button', { name: 'Manage Claude Code' }),
  ).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Manage Claude Code' }));
  expect(
    screen.queryByRole('menuitem', { name: 'Set up manually' }),
  ).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Disconnect' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Refresh status' })).toBeTruthy();
  expect(clientSetup.apply).toHaveBeenCalledTimes(1);
});
