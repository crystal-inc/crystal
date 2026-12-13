import type { UserMcpServer } from '@repo/api-contracts';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useConnectUserMcp } from '@/features/agent/hooks/useConnectUserMcp';
import { useUserMcpServers } from '@/features/agent/queries/useUserMcpServers';
import { getClientHost } from '@/platform';
import { mcpServerMarkId } from './mcpServerMark';

const serverCopy = {
  ready: { label: 'Ready', action: 'Change connection' },
  'setup-needed': { label: 'Setup needed', action: 'Connect' },
  'signed-out': { label: 'Signed out', action: 'Reconnect' },
} satisfies Record<UserMcpServer['state'], { label: string; action: string }>;

async function copyServerName(name: string) {
  try {
    await navigator.clipboard.writeText(name);
    notify('Server name copied.');
  } catch {
    notify('Couldn’t copy the server name.', { severity: 'error' });
  }
}

export function useMcpServerSettings() {
  const { data, refetch } = useUserMcpServers();
  const { connect, pendingId } = useConnectUserMcp();
  const canConnect = !!getClientHost().localAi?.connectUserMcp;
  const refresh = { label: 'Refresh status', onSelect: () => void refetch() };

  return (data?.servers ?? []).map(({ id, name, transport, host, state }) => {
    const copy = serverCopy[state];
    const pending = pendingId === id;
    const remote = transport === 'remote';
    const connectionAction =
      remote && canConnect
        ? { label: copy.action, onSelect: () => void connect(id) }
        : undefined;
    return {
      id,
      name,
      markId: mcpServerMarkId({ name, transport, host }),
      description: remote ? host : 'Local command',
      connection: {
        statusLabel: pending ? 'Connecting…' : copy.label,
        primaryAction: connectionAction ?? refresh,
        menuActions: [
          connectionAction ?? {
            label: 'Copy server name',
            onSelect: () => void copyServerName(name),
          },
          refresh,
        ],
        disabled: pending,
      },
    };
  });
}
