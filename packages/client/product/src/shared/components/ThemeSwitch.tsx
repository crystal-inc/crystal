import type { CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useAppThemeStore,
  type ThemePreference,
} from '@/shared/stores/theme';

const OPTIONS: readonly {
  readonly value: ThemePreference;
  readonly label: string;
  readonly path: string;
}[] = [
  {
    value: 'light',
    label: 'Light appearance',
    path: 'M7.5 2.5V1C7.5.73 7.73.5 8 .5C8.27.5 8.5.73 8.5 1V2.5C8.5 2.77 8.27 3 8 3C7.73 3 7.5 2.77 7.5 2.5ZM12 8C12 10.2 10.2 12 8 12C5.8 12 4 10.2 4 8C4 5.8 5.8 4 8 4C10.2 4 12 5.8 12 8ZM11 8C11 6.35 9.65 5 8 5C6.35 5 5 6.35 5 8C5 9.65 6.35 11 8 11C9.65 11 11 9.65 11 8ZM3.64 4.35C3.83 4.54 4.16 4.54 4.35 4.35C4.54 4.16 4.54 3.83 4.35 3.64L3.35 2.64C3.16 2.45 2.83 2.45 2.64 2.64C2.45 2.83 2.45 3.16 2.64 3.35L3.64 4.35ZM3.64 11.64L2.64 12.64C2.52 12.76 2.47 12.95 2.51 13.12C2.55 13.29 2.7 13.44 2.87 13.48C3.04 13.52 3.23 13.47 3.35 13.35L4.35 12.35C4.47 12.23 4.52 12.04 4.48 11.87C4.44 11.7 4.29 11.55 4.12 11.51C3.95 11.47 3.76 11.52 3.64 11.64ZM12 4.5C12.13 4.5 12.26 4.44 12.35 4.35L13.35 3.35C13.47 3.23 13.52 3.04 13.48 2.87C13.44 2.7 13.29 2.55 13.12 2.51C12.95 2.47 12.76 2.52 12.64 2.64L11.64 3.64C11.5 3.78 11.46 4.01 11.53 4.19C11.6 4.37 11.8 4.5 12 4.5ZM12.35 11.64C12.16 11.45 11.83 11.45 11.64 11.64C11.45 11.83 11.45 12.16 11.64 12.35L12.64 13.35C12.83 13.54 13.16 13.54 13.35 13.35C13.54 13.16 13.54 12.83 13.35 12.64L12.35 11.64ZM3 8C3 7.73 2.77 7.5 2.5 7.5H1C.73 7.5.5 7.73.5 8C.5 8.27.73 8.5 1 8.5H2.5C2.77 8.5 3 8.27 3 8ZM8 13C7.73 13 7.5 13.23 7.5 13.5V15C7.5 15.27 7.73 15.5 8 15.5C8.27 15.5 8.5 15.27 8.5 15V13.5C8.5 13.23 8.27 13 8 13ZM15 7.5H13.5C13.23 7.5 13 7.73 13 8C13 8.27 13.23 8.5 13.5 8.5H15C15.27 8.5 15.5 8.27 15.5 8C15.5 7.73 15.27 7.5 15 7.5Z',
  },
  {
    value: 'dark',
    label: 'Dark appearance',
    path: 'M14.59 8.88C14.46 8.75 14.26 8.71 14.09 8.76C12.15 9.34 10.04 8.81 8.61 7.38C7.18 5.95 6.65 3.84 7.23 1.9C7.28 1.73 7.23 1.53 7.1 1.4C6.97 1.27 6.77 1.22 6.6 1.27C5.29 1.67 4.13 2.49 3.3 3.58C1.82 5.54 1.57 8.2 2.67 10.4C3.77 12.6 6.04 14 8.5 14C9.91 14 11.28 13.54 12.4 12.69C13.49 11.86 14.32 10.69 14.72 9.38C14.77 9.21 14.72 9.01 14.59 8.88ZM11.8 11.89C9.62 13.53 6.53 13.32 4.6 11.39C2.67 9.46 2.46 6.37 4.1 4.19C4.61 3.51 5.29 2.94 6.06 2.56C6.02 2.86 6 3.19 6 3.5C6 7.08 8.92 10 12.5 10C12.81 10 13.13 9.97 13.43 9.93C13.05 10.7 12.48 11.38 11.8 11.89Z',
  },
  {
    value: 'system',
    label: 'Match the system appearance',
    path: 'M13 2.5H3C2.18 2.5 1.5 3.18 1.5 4V11C1.5 11.82 2.18 12.5 3 12.5H13C13.82 12.5 14.5 11.82 14.5 11V4C14.5 3.18 13.82 2.5 13 2.5ZM13.5 11C13.5 11.27 13.27 11.5 13 11.5H3C2.73 11.5 2.5 11.27 2.5 11V4C2.5 3.73 2.73 3.5 3 3.5H13C13.27 3.5 13.5 3.73 13.5 4V11ZM10.5 14C10.5 14.27 10.27 14.5 10 14.5H6C5.73 14.5 5.5 14.27 5.5 14C5.5 13.73 5.73 13.5 6 13.5H10C10.27 13.5 10.5 13.73 10.5 14Z',
  },
];

/**
 * The colours a ThemeSwitch is drawn in, named by role: the track, the selected thumb and its
 * shadow, and the ink of the selected and the quiet options. Each surface that shows the switch
 * maps its own palette onto these.
 */
export interface ThemeSwitchPalette {
  readonly track: string;
  readonly thumb: string;
  readonly shadow: string;
  readonly ink: string;
  readonly inkMuted: string;
}

/**
 * The design's ThemeSwitch: a 32px segmented control choosing Light, Dark or the system's
 * appearance — the one appearance preference, wherever it is offered.
 */
export function ThemeSwitch({
  palette,
  className,
}: {
  readonly palette: ThemeSwitchPalette;
  readonly className?: string;
}) {
  const preference = useAppThemeStore((state) => state.preference);
  const setPreference = useAppThemeStore((state) => state.setPreference);
  const style = {
    '--theme-switch-track': palette.track,
    '--theme-switch-thumb': palette.thumb,
    '--theme-switch-shadow': palette.shadow,
    '--theme-switch-ink': palette.ink,
    '--theme-switch-ink-muted': palette.inkMuted,
  } as CSSProperties;
  return (
    <div
      role='radiogroup'
      aria-label='Appearance'
      className={cn(
        'flex h-8 items-center rounded-lg bg-[var(--theme-switch-track)] p-0.5',
        className,
      )}
      style={style}
    >
      {OPTIONS.map((option) => {
        const active = option.value === preference;
        return (
          <button
            key={option.value}
            type='button'
            role='radio'
            aria-checked={active}
            aria-label={option.label}
            onClick={() => setPreference(option.value)}
            className={cn(
              'flex size-7 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--theme-switch-ink)]',
              active
                ? 'bg-[var(--theme-switch-thumb)] text-[var(--theme-switch-ink)] shadow-[var(--theme-switch-shadow)]'
                : 'text-[var(--theme-switch-ink-muted)] hover:text-[var(--theme-switch-ink)]',
            )}
          >
            <svg
              viewBox='0 0 16 16'
              className='size-4'
              aria-hidden='true'
              focusable='false'
            >
              <path fill='currentColor' d={option.path} />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
