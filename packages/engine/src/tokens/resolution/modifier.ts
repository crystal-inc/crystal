import {
  mixColorsInSpace,
  oklchToRgba,
  rgbaToOklch,
  type RGBA,
} from '@repo/paint';
import type { ColorModifier, ColorSpace } from '../types';
import { parseSource } from '../source/parseSource';
import { evalSource, type EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { materializeNumericPropertyValue } from '../numericPropertyValue';
import { RATIO_SOURCE_POLICY } from '../propertyContracts';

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
  // Preserve the resolved unit until the shared ratio contract has admitted it.
  const amountAst = parseSource(mod.value, 'number');
  const amountResult = evalSource(amountAst, 'number', ctx);
  if (
    amountResult.kind !== 'Resolved' ||
    amountResult.value.type !== 'dimension'
  )
    return undefined;
  const prepared = materializeNumericPropertyValue(
    amountResult.value,
    RATIO_SOURCE_POLICY,
    ctx.baseFontSize,
  );
  if (!prepared.ok || typeof prepared.value !== 'number') return undefined;
  const amount = prepared.value;

  if (mod.type === 'alpha') {
    return { ...base, a: amount };
  }

  if (mod.type === 'mix') {
    // Resolve the mix color
    const mixAst = parseSource(mod.color, 'color');
    const mixResult = evalSource(mixAst, 'color', ctx);
    if (mixResult.kind !== 'Resolved') return undefined;
    const mixLiteral = mixResult.value;
    if (mixLiteral.type !== 'color') return undefined;
    return mixColorsInSpace(base, mixLiteral.rgba, amount, mod.space);
  }

  // lighten / darken — shift OKLCH lightness (perceptually uniform).
  const delta = mod.type === 'lighten' ? amount : -amount;
  return adjustLightnessOklch(base, delta);
}

/**
 * Direct apply — used when the amount and mixWith are already pre-resolved
 * to concrete values rather than source strings.
 *
 * TODO(modifier-range-asymmetry): `applyColorModifier` REFUSES an amount
 * outside 0–1; this one still clamps, because it returns a colour rather than
 * an optional and so has no way to say no. The same authored modifier can
 * therefore answer differently depending on which path evaluated it. Closing
 * the gap means widening this return to `RGBA | undefined` and giving every
 * caller something to do with the refusal — deliberately not done here, where
 * the change under way is the source-string path.
 */
export function applyColorModifierDirect(
  base: RGBA,
  modType: 'lighten' | 'darken' | 'alpha' | 'mix',
  space: ColorSpace,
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

export type { ParsedLiteral };
