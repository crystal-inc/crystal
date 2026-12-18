import { AGENT_LIST_SCROLL } from '@/features/agent-apps/agentListScroll';
import { getClientHost } from '@/platform';
import { AgentSettingsRow } from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import { useMcpServerSettings } from './useMcpServerSettings';

export function UserMcpServersSettings() {
  const localAi = getClientHost().localAi;
  if (
    !localAi?.prepareProvider ||
    !localAi.connectProvider ||
    !localAi.userMcpServers
  )
    return null;
  return <UserMcpServerList />;
}

function UserMcpServerList() {
  const servers = useMcpServerSettings();
  if (servers.length === 0) return null;

  return (
    <SettingsSubsection title='Your MCP servers'>
      <SettingsGroup>
        <div className={AGENT_LIST_SCROLL}>
          {servers.map(({ id, ...row }) => (
            <AgentSettingsRow key={id} {...row} />
          ))}
        </div>
      </SettingsGroup>
    </SettingsSubsection>
  );
}
