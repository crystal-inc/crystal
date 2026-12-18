import type { UserMcpServerStatus } from '@repo/api-contracts';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useUserMcpServers } from '@/features/agent/queries/useUserMcpServers';
import { MCP_CONNECTION_STATUS } from './components/mcpConnectionStatus';

const connectionLabels = {
  ready: 'Change connection',
  'setup-needed': 'Connect',
  'signed-out': 'Reconnect',
} satisfies Record<
  Exclude<UserMcpServerStatus['state'], 'unavailable'>,
  string
>;

const providerLabels = { claude: 'Claude Code', codex: 'Codex' } as const;

async function copyServerName(name: string) {
  try {
    await navigator.clipboard.writeText(name);
    notify('Server name copied.');
  } catch {
    notify('Couldn’t copy the server name.', { severity: 'error' });
  }
}

export function useMcpServerSettings() {
  const {
    servers,
    canConnect,
    connect,
    pendingId,
    failedIds,
    preferences,
    preference,
    refreshStatus,
  } = useUserMcpServers();
  const refresh = {
    label: 'Refresh status',
    onSelect: () => refreshStatus.mutate(),
  };

  return servers.map(
    ({ id, name, transport, host: address, state, provider }) => {
      const pending = pendingId === id;
      const remote = transport === 'remote';
      const description = remote ? address : 'Local command';
      const sharedDescription =
        provider &&
        servers.some(
          (server) =>
            server.id !== id &&
            server.name === name &&
            server.transport === transport &&
            server.host === address,
        );
      const enabled = !preferences?.disabledIds.includes(id);
      const needsSetup =
        enabled &&
        remote &&
        (state === 'setup-needed' || state === 'signed-out');
      const setupDetail = failedIds.has(id)
        ? 'Couldn’t connect to this MCP server. Try again.'
        : state === 'signed-out'
          ? 'Sign in again to reconnect this MCP server.'
          : 'This MCP server requires sign-in.';
      const connectionAction =
        remote && state !== 'unavailable' && canConnect
          ? { label: connectionLabels[state], onSelect: () => void connect(id) }
          : undefined;
      return {
        id,
        name,
        description:
          provider && description && sharedDescription
            ? `${description} · ${providerLabels[provider]}`
            : description,
        action: needsSetup
          ? {
              label: 'Set up',
              accessibleLabel: `Set up ${name}`,
              disabled: pending || !connectionAction,
              onClick: () => void connect(id),
            }
          : undefined,
        connection: {
          status: pending
            ? MCP_CONNECTION_STATUS.connecting
            : !enabled
              ? MCP_CONNECTION_STATUS.disabled
              : needsSetup
                ? { ...MCP_CONNECTION_STATUS.setupNeeded, detail: setupDetail }
                : state === 'unavailable'
                  ? {
                      ...MCP_CONNECTION_STATUS.setupNeeded,
                      label: 'Unavailable',
                      detail: remote
                        ? 'Crystal couldn’t connect to this MCP server.'
                        : 'Crystal couldn’t find the MCP server command.',
                    }
                  : MCP_CONNECTION_STATUS.installed,
          toggle:
            preferences && !needsSetup
              ? {
                  checked: enabled,
                  disabled: pending || preference.isPending,
                  onChange: (enabled: boolean) =>
                    preference.mutate({ serverId: id, enabled }),
                }
              : undefined,
          menuActions: needsSetup
            ? [refresh]
            : [
                connectionAction ?? {
                  label: 'Copy server name',
                  onSelect: () => void copyServerName(name),
                },
                refresh,
              ],
          menuDisabled: pending || refreshStatus.isPending,
        },
      };
    },
  );
}
