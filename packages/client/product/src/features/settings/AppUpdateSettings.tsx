import { useId } from 'react';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import type { AppUpdateChannel } from '@/platform';
import { useAppUpdatePreferences } from './core/hooks/useAppUpdatePreferences';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';

export function AppUpdateSettings() {
  const { preferences, saving, error, setChannel } = useAppUpdatePreferences();
  const descriptionId = useId();
  if (!preferences && !error) return null;
  return (
    <SettingsSection title='Updates'>
      {preferences ? (
        <SettingsGroup>
          <SettingsRow label='Current version'>
            <span className='select-text text-[13px] tabular-nums text-[var(--dashboard-text-secondary)]'>
              {preferences.version}
            </span>
          </SettingsRow>
          <SettingsRow
            label='Update channel'
            description={
              <span id={descriptionId} role='status'>
                {preferences.waitingForStable
                  ? 'Stable can’t open your Nightly data yet. Crystal will wait for a compatible release. Choose Nightly to cancel the switch.'
                  : 'Join our beta testers on Nightly and try new features before they reach Stable.'}
              </span>
            }
          >
            <SegmentedControl<AppUpdateChannel>
              ariaLabel='Update channel'
              ariaDescribedBy={descriptionId}
              className='w-36 shrink-0 [&>button]:h-[30px]'
              value={preferences.channel}
              onChange={(channel) => void setChannel(channel)}
              options={[
                { value: 'stable', content: 'Stable', disabled: saving },
                { value: 'nightly', content: 'Nightly', disabled: saving },
              ]}
            />
          </SettingsRow>
        </SettingsGroup>
      ) : null}
      {error ? (
        <p
          role='alert'
          className='px-0.5 text-[12px] leading-4 text-[var(--dashboard-danger)]'
        >
          {error}
        </p>
      ) : null}
    </SettingsSection>
  );
}
