import { mixColorsInSpace, oklchToRgba, rgbaToOklch, type RGBA } from '@repo/paint';
import type { ColorModifier, Variable } from '../types';
import { parseSource } from '../source/parseSource';
import { evalSource, type EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';

/**
 * Apply a ColorModifier to a base RGBA using the specified color space.
 *
 * Pure — resolves the modifier's `value` (amount) and optional `color`
 * (for mix) from the provided context, then applies the operation.
 *
 * NOTE on the `space` parameter:
 * - `mix` honours the requested space by interpolating via culori
 *   (@repo/paint/mixColorsInSpace). Supported spaces: srgb/hsl/lch/p3.
 * - `lighten` / `darken` always use OKLCH internally. OKLCH is perceptually
 *   uniform and produces better-looking results than per-space lightness
 *   adjustment across the board, so we normalise here instead of dispatching
 *   on `space`.
 * - `alpha` is colorspace-agnostic.
 *
 * Returns undefined when the modifier's amount or mixWith can't be resolved.
 */
export function applyColorModifier(
  base: RGBA,
  mod: ColorModifier,
  ctx: EvalContext,
): RGBA | undefined {
  // Resolve amount as a number literal
  const amountAst = parseSource(mod.value, 'number');
  const amountResult = evalSource(amountAst, 'number', ctx);
  if (!amountResult.ok) return undefined;
  const amountLiteral = amountResult.value;
  if (amountLiteral.type !== 'dimension') return undefined;
  const amount = amountLiteral.value;

  if (mod.type === 'alpha') {
    return { ...base, a: clamp01(amount) };
  }

  if (mod.type === 'mix') {
    // Resolve the mix color
    const mixAst = parseSource(mod.color, 'color');
    const mixResult = evalSource(mixAst, 'color', ctx);
    if (!mixResult.ok) return undefined;
    const mixLiteral = mixResult.value;
    if (mixLiteral.type !== 'color') return undefined;
    return mixColorsInSpace(base, mixLiteral.rgba, amount, mod.space);
  }

  // lighten / darken — shift OKLCH lightness (perceptually uniform).
  const delta = mod.type === 'lighten' ? amount : -amount;
  return adjustLightnessOklch(base, delta);
}

/**
 * Legacy direct apply — used when amount and mixWith are pre-resolved.
 * Kept for backward-compatible call sites in tests.
 */
export function applyColorModifierDirect(
  base: RGBA,
  modType: 'lighten' | 'darken' | 'alpha' | 'mix',
  space: import('../types').ColorSpace,
  amount: number,
  mixWith?: RGBA,
): RGBA {
  if (modType === 'alpha') {
    return { ...base, a: clamp01(amount) };
  }

  if (modType === 'mix') {
    if (!mixWith) return base;
    return mixColorsInSpace(base, mixWith, amount, space);
  }

  const delta = modType === 'lighten' ? amount : -amount;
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

/**
 * Build an EvalContext from a flat context map (for use in modifier resolution).
 * Looks up the token's source string for each path.
 */
export function makeEvalContext(
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
): EvalContext {
  return {
    lookup: (path: string): string | null => {
      const v = context.get(path);
      if (!v) return null;
      // For primitive tokens: return the source string directly
      if ('source' in v.value && typeof (v.value as { source?: unknown }).source === 'string') {
        return (v.value as { source: string }).source;
      }
      return null;
    },
    visited,
  };
}

// Keep old name as alias for backward compat with tests
export function applyColorOperation(
  base: RGBA,
  operation: { type: 'lighten' | 'darken' | 'alpha' | 'mix'; space: import('../types').ColorSpace },
  amount: number,
  mixWith?: RGBA,
): RGBA {
  return applyColorModifierDirect(base, operation.type, operation.space, amount, mixWith);
}

export type { ParsedLiteral };
