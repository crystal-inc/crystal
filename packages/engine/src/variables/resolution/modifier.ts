import { mixColorsInSpace, oklchToRgba, rgbaToOklch, type RGBA } from '@repo/paint';
import type { ColorOperation } from '../types';

/**
 * Apply a color operation to a base RGBA using the specified color space.
 *
 * Pure — does not resolve references itself. The caller must resolve the
 * base color, the operation's `amount`, and (for `mix`) the `mixWith`
 * color upstream before invoking this.
 *
 * NOTE on the `space` parameter:
 * - `mix` honours the requested space by interpolating via culori
 *   (@repo/paint/mixColorsInSpace). Supported spaces: srgb/hsl/lch/p3.
 * - `lighten` / `darken` always use OKLCH internally. OKLCH is perceptually
 *   uniform and produces better-looking results than per-space lightness
 *   adjustment across the board, so we normalise here instead of dispatching
 *   on `space`.
 * - `alpha` is colorspace-agnostic.
 */
export function applyColorOperation(
  base: RGBA,
  operation: ColorOperation,
  amount: number,
  mixWith?: RGBA,
): RGBA {
  if (operation.type === 'alpha') {
    // Alpha operation is colorspace-agnostic.
    return { ...base, a: clamp01(amount) };
  }

  if (operation.type === 'mix') {
    if (!mixWith) return base;
    return mixColorsInSpace(base, mixWith, amount, operation.space);
  }

  // lighten / darken — shift OKLCH lightness (perceptually uniform).
  const delta = operation.type === 'lighten' ? amount : -amount;
  return adjustLightnessOklch(base, delta);
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function adjustLightnessOklch(rgba: RGBA, delta: number): RGBA {
  const oklch = rgbaToOklch(rgba);
  return oklchToRgba({
    ...oklch,
    l: clamp01(oklch.l + delta),
  });
}
