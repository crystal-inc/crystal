import type { BlendMode } from '@repo/paint';
import type { PushWarning } from './importWarnings';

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

export function convertBlendMode(mode: string | undefined, push?: PushWarning): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  const candidate = mode.toLowerCase().replace(/_/g, '-');
  if (VALID_BLEND_MODES.has(candidate as BlendMode)) return candidate as BlendMode;
  // No engine equivalent (Figma's LINEAR_BURN / LINEAR_DODGE "Plus darker/lighter",
  // or a future mode). Fell back to Normal — surface it instead of dropping silently.
  push?.('Blend mode', `Blend mode "${mode}" isn't supported and was set to Normal`);
  return 'normal';
}
