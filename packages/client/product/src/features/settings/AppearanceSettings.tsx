import { cn } from '@repo/ui-kit/utils/cn';
import { useThemePreference } from '@/shared/hooks/useThemePreference';
import type { ThemePreference } from '@/shared/stores/theme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  DARK_WORK_SURFACE_COLOR,
} from '@/shared/work-surface';
import { SettingsGroup, SettingsRow } from './components/SettingsGroup';

const THEMES: readonly { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

export function AppearanceSettings() {
  const { preference, setPreference } = useThemePreference();
  return (
    <SettingsGroup>
      <SettingsRow label='Theme' description='Choose how Crystal looks.'>
        <div
          role='group'
          aria-label='Theme'
          className='grid w-[300px] max-w-full grid-cols-3 gap-3'
        >
          {THEMES.map(({ value, label }) => (
            <button
              key={value}
              type='button'
              aria-pressed={preference === value}
              onClick={() => setPreference(value)}
              className='flex flex-col gap-2 rounded-lg p-1 text-label text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
            >
              <div
                aria-hidden='true'
                className={cn(
                  'relative flex h-14 w-full overflow-hidden rounded-lg border p-1.5',
                  preference === value
                    ? 'border-primary'
                    : 'border-[var(--panel-border)]',
                )}
                style={{
                  background:
                    value === 'system'
                      ? `linear-gradient(90deg, ${DEFAULT_WORK_SURFACE_COLOR} 50%, ${DARK_WORK_SURFACE_COLOR} 50%)`
                      : value === 'light'
                        ? DEFAULT_WORK_SURFACE_COLOR
                        : DARK_WORK_SURFACE_COLOR,
                }}
              >
                <div
                  className={cn(
                    'h-full w-3 rounded-sm',
                    value === 'dark' ? 'bg-white/10' : 'bg-black/10',
                  )}
                />
                <div
                  className={cn(
                    'ml-1 flex flex-1 flex-col gap-1 rounded-sm p-1.5',
                    value === 'dark' ? 'bg-black/30' : 'bg-white',
                  )}
                >
                  <div
                    className={cn(
                      'h-1 w-4/5 rounded-full',
                      value === 'dark' ? 'bg-white/30' : 'bg-black/20',
                    )}
                  />
                  <div
                    className={cn(
                      'h-1 w-1/2 rounded-full',
                      value === 'dark' ? 'bg-white/20' : 'bg-black/10',
                    )}
                  />
                </div>
              </div>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </SettingsRow>
    </SettingsGroup>
  );
}
