import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { McpSetupChoice } from '@repo/api-contracts/mcp-host/client-setup';
import { getClientHost } from '@/platform';
import { McpSettings } from '@/features/settings/McpSettings';

const host = getClientHost();
const previousMcp = host.mcp;
afterEach(() => {
  cleanup();
  host.mcp = previousMcp;
});

/** Claude Code to add, Codex already added, and two less known apps behind "more". */
function deviceHost() {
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
          status: 'absent' as const,
          via: [],
        },
        {
          client: 'codex' as const,
          installed: true,
          status: 'configured' as const,
          via: [],
        },
        {
          client: 'vscode' as const,
          installed: false,
          status: 'absent' as const,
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
          status: 'absent' as const,
          via: [],
        },
      ],
    })),
    apply: vi.fn(async (choice: McpSetupChoice) =>
      choice.mode === 'automatic'
        ? choice.clients.map((client) => ({
            client,
            status: 'configured' as const,
          }))
        : [],
    ),
  };
  host.mcp = { relayOrigin: 'http://127.0.0.1:23589', clientSetup };
  return clientSetup;
}

function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <McpSettings />
    </QueryClientProvider>,
  );
}

it('lists the popular apps first, the rest on a click, and adds Crystal to the ticked ones', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  const apps = await screen.findByRole('group', {
    name: 'Agent apps on this Mac',
  });
  // Popular apps lead; the others wait behind one click.
  expect(within(apps).getByText('Claude Code')).toBeTruthy();
  expect(within(apps).getByText('Codex')).toBeTruthy();
  expect(within(apps).queryByText('Zed')).toBeNull();
  expect(within(apps).getByRole('status').textContent).toBe('Added');
  expect(
    screen.getByRole('button', { name: 'Show 2 more apps' }).className,
  ).toContain('border-b border-[var(--dashboard-border-subtle)]');
  await user.click(screen.getByRole('button', { name: 'Show 2 more apps' }));
  expect(within(apps).getByText('Zed')).toBeTruthy();
  // Untick Goose, then add to the rest.
  await user.click(screen.getByRole('checkbox', { name: 'Add to Goose' }));
  await user.click(screen.getByRole('button', { name: 'Add to 2 apps' }));
  expect(clientSetup.apply).toHaveBeenCalledWith({
    mode: 'automatic',
    clients: ['claude-code', 'zed'],
  });
  expect(await within(apps).findAllByText('Added')).toHaveLength(3);
});

it('shows the manual instructions on request, with no change to any app', async () => {
  const user = userEvent.setup();
  const clientSetup = deviceHost();
  renderSettings();
  await screen.findByRole('group', { name: 'Agent apps on this Mac' });
  await user.click(screen.getByRole('button', { name: 'Set up manually' }));
  expect(
    screen.getByRole('tab', { name: 'Claude Code', selected: true }),
  ).toBeTruthy();
  expect(
    screen.getByText(
      'claude mcp add --scope user --transport http crystal http://127.0.0.1:23589/mcp',
    ),
  ).toBeTruthy();
  expect(clientSetup.apply).not.toHaveBeenCalled();
});
