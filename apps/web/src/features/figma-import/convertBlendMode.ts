import type { BlendMode } from '@repo/paint';

// The engine's BlendMode set (the 16 CSS blend modes + 'normal'). Figma modes
// map onto these by lowercasing + dash-joining (MULTIPLY → multiply,
// COLOR_BURN → color-burn). Anything that doesn't land in this set — Figma's
// LINEAR_BURN / LINEAR_DODGE ("Plus darker / lighter"), or a future mode — has
// no engine equivalent and must fall back to 'normal' rather than produce an
// invalid value the renderer can't interpret.
const VALID_BLEND_MODES = new Set<BlendMode>([
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
]);

export function convertBlendMode(mode: string | undefined): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  const candidate = mode.toLowerCase().replace(/_/g, '-');
  return VALID_BLEND_MODES.has(candidate as BlendMode) ? (candidate as BlendMode) : 'normal';
}
