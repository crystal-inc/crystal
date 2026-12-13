import { AgentSettingsRow } from './components/AgentSettingsRow';
import { McpServerMark } from './components/McpServerMark';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import { useMcpServerSettings } from './useMcpServerSettings';

export function UserMcpServersSettings() {
  const servers = useMcpServerSettings();
  if (servers.length === 0) return null;

  return (
    <SettingsSubsection title='Your MCP servers'>
      <SettingsGroup>
        {servers.map(({ id, markId, ...row }) => (
          <AgentSettingsRow
            key={id}
            {...row}
            mark={<McpServerMark id={markId} />}
          />
        ))}
      </SettingsGroup>
    </SettingsSubsection>
  );
}
