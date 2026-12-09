import type { Side } from '@repo/shared';
import { SIDE_KEYS, uniformValue, perSideValue } from '@repo/shared';
import type { StrokeWeight } from '../types/stroke';

/**
 * The effective SCALAR width — the single number consumers use for bounds,
 * stroke outset, snapping, and any single-value render path. A uniform weight
 * is its value; a per-side weight reduces to the MAX side (the largest painted
 * reach outside the box), so hit-testing / selection bounds never clip a thick
 * edge.
 */
export function strokeScalarWidth(weight: StrokeWeight): number {
  if (weight.kind === 'uniform') return weight.value;
  const { top, right, bottom, left } = weight.values;
  return Math.max(top, right, bottom, left);
}

/** Collapse a per-side weight to uniform ONLY when all four sides are equal. */
export function collapseStrokeWeight(weight: StrokeWeight): StrokeWeight {
  if (weight.kind === 'uniform') return weight;
  const { top, right, bottom, left } = weight.values;
  return top === right && right === bottom && bottom === left
    ? uniformValue(top)
    : weight;
}

const isFiniteNonNegative = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Authoring validation — every edge finite and non-negative. */
export function isValidStrokeWeight(weight: StrokeWeight): boolean {
  return weight.kind === 'uniform'
    ? isFiniteNonNegative(weight.value)
    : SIDE_KEYS.every((side) => isFiniteNonNegative(weight.values[side]));
}

/**
 * Decode an untrusted / persisted value into the ONE normalized `StrokeWeight`,
 * or `null` when it is not a valid weight. Never returns NaN and never silently
 * clamps a corrupt value — the caller decides what a `null` means (the engine's
 * `decodeStrokeWeight` maps it to a typed `SceneSchemaError`). A bare number is
 * NOT accepted: there is no legacy scalar-`width` compatibility path.
 */
export function parseStrokeWeight(raw: unknown): StrokeWeight | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as { kind?: unknown; value?: unknown; values?: unknown };
  if (r.kind === 'uniform') {
    return isFiniteNonNegative(r.value) ? uniformValue(r.value) : null;
  }
  if (r.kind === 'per-side') {
    const v = r.values;
    if (typeof v !== 'object' || v === null) return null;
    const sides = v as Record<Side, unknown>;
    if (!SIDE_KEYS.every((side) => isFiniteNonNegative(sides[side])))
      return null;
    return perSideValue({
      top: sides.top as number,
      right: sides.right as number,
      bottom: sides.bottom as number,
      left: sides.left as number,
    });
  }
  return null;
}
