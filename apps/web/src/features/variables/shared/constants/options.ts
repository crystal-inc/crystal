import type { ThemeSetConfig } from '@repo/engine/variables';

/** Options for textCase variable select. */
export const TEXT_CASE_OPTIONS = ['none', 'uppercase', 'lowercase', 'capitalize'] as const;

/** Options for textDecoration variable select. */
export const TEXT_DECORATION_OPTIONS = ['none', 'underline', 'strikethrough'] as const;

/** Cycle order for theme set status toggles. */
export const STATUS_CYCLE: ThemeSetConfig['status'][] = ['enabled', 'source', 'disabled'];

/** Icon glyphs for each theme set status. */
export const STATUS_ICON: Record<ThemeSetConfig['status'], string> = {
  enabled: '\u2611',
  source: '\u25CB',
  disabled: '\u2610',
};
