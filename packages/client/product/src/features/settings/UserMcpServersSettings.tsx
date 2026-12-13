import { AppMark } from '@/shared/components/AppMark';
import { AgentSettingsRow } from './components/AgentSettingsRow';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';
import { useMcpServerSettings } from './useMcpServerSettings';

export function UserMcpServersSettings() {
  const servers = useMcpServerSettings();
  if (servers.length === 0) return null;

  return (
    <SettingsSubsection title='Your MCP servers'>
      <SettingsGroup>
        {servers.map(({ id, ...row }) => (
          <AgentSettingsRow
            key={id}
            {...row}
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
          />
        ))}
      </SettingsGroup>
    </SettingsSubsection>
  );
}
