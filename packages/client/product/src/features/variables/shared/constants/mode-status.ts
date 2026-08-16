import type { TokenSetStatus } from '@repo/engine/variables';

/** Cycle order for Token Set status toggles. */
export const STATUS_CYCLE: TokenSetStatus[] = ['enabled', 'reference-only', 'disabled'];

/** Icon glyphs for each Token Set status. */
export const STATUS_ICON: Record<TokenSetStatus, string> = {
  enabled: '\u2611',
  'reference-only': '\u25CB',
  disabled: '\u2610',
};
