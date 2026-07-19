import type { Edge, PerSideValue } from '@repo/shared';
import { EDGE_KEYS, uniformValue, perSideValue, mapEdges, edgeValuesEqual } from '@repo/shared';
import type { StrokeWeight } from '../types/stroke';

type PerSideWeight = PerSideValue<number>;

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

/** Read one edge's width (a uniform weight returns its value for every edge). */
export function strokeWeightEdge(weight: StrokeWeight, edge: Edge): number {
  return weight.kind === 'uniform' ? weight.value : weight.values[edge];
}

/** Expand to a per-side weight — a uniform weight copies its value to all four sides. */
export function expandStrokeWeight(weight: StrokeWeight): PerSideWeight {
  return weight.kind === 'per-side'
    ? perSideValue(weight.values)
    : perSideValue({ top: weight.value, right: weight.value, bottom: weight.value, left: weight.value });
}

/** Collapse a per-side weight to uniform ONLY when all four sides are equal. */
export function collapseStrokeWeight(weight: StrokeWeight): StrokeWeight {
  if (weight.kind === 'uniform') return weight;
  const { top, right, bottom, left } = weight.values;
  return top === right && right === bottom && bottom === left
    ? uniformValue(top)
    : weight;
}

/**
 * Set ONE edge, preserving the others — the stable-edge-field write. A uniform
 * weight is expanded to per-side first, so binding a single edge naturally makes
 * the stroke per-side.
 */
export function withStrokeWeightEdge(weight: StrokeWeight, edge: Edge, value: number): StrokeWeight {
  const per = expandStrokeWeight(weight);
  return perSideValue({ ...per.values, [edge]: value });
}

/** Map every scalar edge through `fn` (uniform maps its value; per-side maps all sides). */
export function mapStrokeWeight(weight: StrokeWeight, fn: (value: number) => number): StrokeWeight {
  return weight.kind === 'uniform'
    ? uniformValue(fn(weight.value))
    : perSideValue(mapEdges(weight.values, fn));
}

/** Deep-copy a stroke weight (no shared `values` reference). */
export function cloneStrokeWeight(weight: StrokeWeight): StrokeWeight {
  return weight.kind === 'uniform'
    ? uniformValue(weight.value)
    : perSideValue(weight.values);
}

/** Structural equality — a uniform and an all-equal per-side never compare equal. */
export function strokeWeightsEqual(a: StrokeWeight, b: StrokeWeight): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'uniform') return a.value === (b as typeof a).value;
  return edgeValuesEqual(a.values, (b as typeof a).values);
}

const isFiniteNonNegative = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Authoring validation — every edge finite and non-negative. */
export function isValidStrokeWeight(weight: StrokeWeight): boolean {
  return weight.kind === 'uniform'
    ? isFiniteNonNegative(weight.value)
    : EDGE_KEYS.every((edge) => isFiniteNonNegative(weight.values[edge]));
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
    const edges = v as Record<Edge, unknown>;
    if (!EDGE_KEYS.every((edge) => isFiniteNonNegative(edges[edge]))) return null;
    return perSideValue({
      top: edges.top as number,
      right: edges.right as number,
      bottom: edges.bottom as number,
      left: edges.left as number,
    });
  }
  return null;
}
