import type { BlendMode } from '@repo/paint';
import type { PushWarning } from './importWarnings';

// The engine's BlendMode set (the 16 CSS blend modes + 'normal' + linear-dodge).
// Figma modes map onto these by lowercasing + dash-joining (MULTIPLY → multiply,
// COLOR_BURN → color-burn, LINEAR_DODGE → linear-dodge). Anything that doesn't
// land in this set — Figma's LINEAR_BURN ("Plus darker", needs a custom SkSL
// blender), or a future mode — has no engine equivalent and must fall back to
// 'normal' rather than produce an invalid value the renderer can't interpret.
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
  // LINEAR_DODGE ("Plus lighter" / additive) → native Skia Plus. Previously fell
  // back to 'normal' silently; now mapped through the generic dash-join path.
  'linear-dodge',
]);

export function convertBlendMode(mode: string | undefined, push?: PushWarning): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  const candidate = mode.toLowerCase().replace(/_/g, '-');
  if (VALID_BLEND_MODES.has(candidate as BlendMode)) return candidate as BlendMode;
  // No engine equivalent (Figma's LINEAR_BURN "Plus darker", or a future mode).
  // Fell back to Normal — surface it instead of dropping silently.
  push?.('Blend mode', `Blend mode "${mode}" isn't supported and was set to Normal`);
  return 'normal';
}
