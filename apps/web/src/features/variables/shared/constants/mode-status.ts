import type { ModeSetConfig } from '@repo/engine/variables';

/** Cycle order for mode set status toggles. */
export const STATUS_CYCLE: ModeSetConfig['status'][] = ['enabled', 'source', 'disabled'];

/** Icon glyphs for each mode set status. */
export const STATUS_ICON: Record<ModeSetConfig['status'], string> = {
  enabled: '\u2611',
  source: '\u25CB',
  disabled: '\u2610',
};
