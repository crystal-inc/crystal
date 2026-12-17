import { BLEND_MODES, type BlendMode } from '@repo/paint';
import type { PushWarning } from './importWarnings';

// Figma modes map onto the engine's BLEND_MODES by lowercasing + dash-joining
// (MULTIPLY -> multiply, LINEAR_DODGE -> linear-dodge). A mode that lands
// outside the set (a future Figma-only mode) falls back to 'normal' and is
// reported, never dropped silently.
export function convertBlendMode(
  mode: string | undefined,
  push?: PushWarning,
): BlendMode {
  if (!mode || mode === 'PASS_THROUGH' || mode === 'NORMAL') return 'normal';
  const candidate = mode.toLowerCase().replace(/_/g, '-');
  if ((BLEND_MODES as readonly string[]).includes(candidate))
    return candidate as BlendMode;
  // No engine equivalent (a future Figma-only mode). Fell back to Normal:
  // surface it instead of dropping silently.
  push?.(
    'Blend mode',
    `Blend mode "${mode}" isn't supported and was set to Normal`,
  );
  return 'normal';
}
