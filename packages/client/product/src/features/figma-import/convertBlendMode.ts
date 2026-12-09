import type { BlendMode } from '@repo/paint';
import type { PushWarning } from './importWarnings';

// The engine's BlendMode set (the 16 CSS blend modes + 'normal' + the two
// render-core-only modes linear-dodge / linear-burn). Figma modes map onto these
// by lowercasing + dash-joining (MULTIPLY → multiply, COLOR_BURN → color-burn,
// LINEAR_DODGE → linear-dodge, LINEAR_BURN → linear-burn). Anything that doesn't
// land in this set — a future Figma mode with no engine equivalent — must fall
// back to 'normal' rather than produce an invalid value the renderer can't
// interpret (and is reported, never dropped silently).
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
  // LINEAR_DODGE ("Plus lighter" / additive) → native Skia Plus, and LINEAR_BURN
  // ("Plus darker" / subtractive) → a custom SkSL blender. Both previously fell
  // back to 'normal'; now mapped through the generic dash-join path.
  'linear-dodge',
  'linear-burn',
]);

export function convertBlendMode(
  mode: string | undefined,
  push?: PushWarning,
): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  const candidate = mode.toLowerCase().replace(/_/g, '-');
  if (VALID_BLEND_MODES.has(candidate as BlendMode))
    return candidate as BlendMode;
  // No engine equivalent (a future Figma-only mode). Fell back to Normal —
  // surface it instead of dropping silently.
  push?.(
    'Blend mode',
    `Blend mode "${mode}" isn't supported and was set to Normal`,
  );
  return 'normal';
}
