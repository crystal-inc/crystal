import type { UserMcpServer } from '@repo/api-contracts';
import { useConnectUserMcp } from '@/features/agent/hooks/useConnectUserMcp';
import { useUserMcpServers } from '@/features/agent/queries/useUserMcpServers';
import { getClientHost } from '@/platform';
import { AppMark } from '@/shared/components/AppMark';
import { AgentSettingsRow } from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import {
  SUCCESS_STATUS_TONE,
  WARNING_STATUS_TONE,
} from './components/StatusPill';

const serverCopy = {
  ready: {
    label: 'Ready',
    className: SUCCESS_STATUS_TONE,
    action: 'Change connection',
  },
  'setup-needed': {
    label: 'Setup needed',
    className: WARNING_STATUS_TONE,
    action: 'Connect',
  },
  'signed-out': {
    label: 'Signed out',
    className: WARNING_STATUS_TONE,
    action: 'Reconnect',
  },
} satisfies Record<
  UserMcpServer['state'],
  { label: string; className: string; action: string }
>;

export function UserMcpServersSettings() {
  const servers = useUserMcpServers().data?.servers;
  const { connect, pendingId } = useConnectUserMcp();
  const canConnect = !!getClientHost().localAi?.connectUserMcp;
  if (!servers?.length) return null;

  return (
    <SettingsSubsection title='Your MCP servers'>
      <SettingsGroup>
        {servers.map((server) => {
          const copy = serverCopy[server.state];
          return (
            <AgentSettingsRow
              key={server.id}
              name={server.name}
              company={
                server.transport === 'command' ? 'Local command' : server.host
              }
              status={copy}
              mark={
                <AppMark>
                  <svg
                    aria-hidden='true'
                    width='16'
                    height='16'
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='1.6'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                  >
                    <path d='M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0V7zM12 17v4' />
                  </svg>
                </AppMark>
              }
              action={
                server.transport === 'remote' && canConnect
                  ? {
                      label: copy.action,
                      disabled: pendingId === server.id,
                      onClick: () => void connect(server.id),
                    }
                  : undefined
              }
            />
          );
        })}
      </SettingsGroup>
    </SettingsSubsection>
  );
}
