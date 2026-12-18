import type { UserMcpServerStatus } from '@repo/api-contracts';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useUserMcpServers } from '@/features/agent/queries/useUserMcpServers';
import { groupMcpServers, type McpServerGroup } from './mcpServerGroups';
import { MCP_CONNECTION_STATUS } from './components/mcpConnectionStatus';

const connectionLabels = {
  ready: 'Change connection',
  'setup-needed': 'Connect',
  'signed-out': 'Reconnect',
} satisfies Record<
  Exclude<UserMcpServerStatus['state'], 'unavailable'>,
  string
>;

async function copyServerName(name: string) {
  try {
    await navigator.clipboard.writeText(name);
    notify('Server name copied.');
  } catch {
    notify('Couldn’t copy the server name.', { severity: 'error' });
  }
}

function groupStatus(
  group: McpServerGroup,
  pending: boolean,
  failedIds: ReadonlySet<string>,
) {
  if (pending) return MCP_CONNECTION_STATUS.connecting;
  if (group.restriction)
    return {
      ...MCP_CONNECTION_STATUS.setupNeeded,
      label: group.blocked ? 'Disabled by provider' : 'Partially enabled',
      detail: group.restriction,
    };
  if (!group.checked) return MCP_CONNECTION_STATUS.disabled;
  const { setup } = group;
  if (setup)
    return {
      ...MCP_CONNECTION_STATUS.setupNeeded,
      detail: failedIds.has(setup.server.id)
        ? 'Couldn’t connect to this MCP server. Try again.'
        : setup.server.state === 'signed-out'
          ? 'Sign in again to reconnect this MCP server.'
          : 'This MCP server requires sign-in.',
    };
  if (group.unavailable)
    return {
      ...MCP_CONNECTION_STATUS.setupNeeded,
      label: 'Unavailable',
      detail:
        group.members[0]!.server.transport === 'remote'
          ? 'Crystal couldn’t connect to this MCP server.'
          : 'Crystal couldn’t start or connect to this local MCP server.',
    };
  return MCP_CONNECTION_STATUS.installed;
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

  return groupMcpServers(servers, preferences?.disabledIds ?? []).map(
    (group) => {
      const {
        id,
        name,
        description,
        providers,
        members,
        setup,
        checked,
        blocked,
        mixed,
      } = group;
      const pending =
        members.some((m) => m.server.id === pendingId) ||
        (refreshStatus.isPending && refreshStatus.variables === id);
      const connections = members.flatMap(({ server, label }) => {
        if (
          !canConnect ||
          server.transport !== 'remote' ||
          server.state === 'unavailable' ||
          server.disabledByProvider
        )
          return [];
        const action = connectionLabels[server.state];
        return [
          {
            label:
              members.length > 1 && label ? `${action} · ${label}` : action,
            onSelect: () => void connect(server.id),
          },
        ];
      });
      const onChange = (enabled: boolean) =>
        preference.mutate({ serverId: id, enabled });
      return {
        id,
        name,
        description,
        providers,
        action: setup
          ? {
              label: 'Set up',
              accessibleLabel: `Set up ${name}`,
              disabled: pending || !canConnect,
              onClick: () => void connect(setup.server.id),
            }
          : undefined,
        connection: {
          status: groupStatus(group, pending, failedIds),
          toggle:
            preferences && !setup
              ? {
                  checked,
                  disabled: blocked || pending || preference.isPending,
                  onChange,
                }
              : undefined,
          menuActions: [
            ...(preferences && mixed
              ? [
                  {
                    label: 'Disable in Crystal',
                    onSelect: () => onChange(false),
                  },
                ]
              : []),
            ...(connections.length
              ? setup && members.length === 1
                ? []
                : connections
              : [
                  {
                    label: 'Copy server name',
                    onSelect: () => void copyServerName(name),
                  },
                ]),
            {
              label: 'Refresh status',
              onSelect: () => refreshStatus.mutate(id),
            },
          ],
          menuDisabled:
            pending || refreshStatus.isPending || preference.isPending,
        },
      };
    },
  );
}
