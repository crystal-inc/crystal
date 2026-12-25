import { ThemeSwitch } from '@/shared/components/ThemeSwitch';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from './components/SettingsGroup';

export function AppearanceSettings() {
  return (
    <SettingsSection title='Appearance'>
      <SettingsGroup>
        <SettingsRow label='Theme' description='Choose how Crystal looks.'>
          <ThemeSwitch />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
