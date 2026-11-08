import { ThemeSwitch } from '@/shared/components/ThemeSwitch';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';

/** The dashboard's palette for the switch: a well for the track, the raised thumb. */
const SETTINGS_SWITCH_PALETTE = {
  track: 'var(--dashboard-well)',
  thumb: 'var(--dashboard-raised)',
  shadow: 'var(--dashboard-shadow)',
  ink: 'var(--dashboard-text)',
  inkMuted: 'var(--dashboard-text-tertiary)',
};

export function AppearanceSettings() {
  return (
    <SettingsSection title='Appearance'>
      <SettingsGroup>
        <SettingsRow label='Theme' description='Choose how Crystal looks.'>
          <ThemeSwitch palette={SETTINGS_SWITCH_PALETTE} />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
