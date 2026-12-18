import { IntegratedAgentList } from './components/IntegratedAgentList';
import { SettingsGroup, SettingsSubsection } from './components/SettingsGroup';

export function AgentsSettings() {
  return (
    <SettingsSubsection title='Integrated agents'>
      <IntegratedAgentList
        fallback={
          <SettingsGroup>
            <div className='flex flex-col gap-0.5 py-4'>
              <h2 className='text-[13px] font-medium leading-5 text-[var(--dashboard-text)]'>
                Agents are available on desktop
              </h2>
              <p className='text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
                Use Codex and Claude Code in Crystal for macOS with your
                subscription or API account.
              </p>
            </div>
          </SettingsGroup>
        }
      />
    </SettingsSubsection>
  );
}
