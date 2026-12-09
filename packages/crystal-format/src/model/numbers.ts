import type { CrystalAttrValue } from './types';

const PRECISION = 1e4;

/** At most 4 decimals; `-0` becomes `0`. Non-finite input is the caller's bug and throws. */
export function canonicalNumber(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(`canonicalNumber: non-finite value ${value}`);
  }
  const rounded = Math.round(value * PRECISION) / PRECISION;
  return rounded === 0 ? 0 : rounded;
}

/** Applies `canonicalNumber` to every number nested in a JSON-shaped value. */
export function canonicalizeValue(value: CrystalAttrValue): CrystalAttrValue {
  return canonicalizeAttributeValue(value);
}

/** Report numeric rounding while projecting a live node for reuse by an editor request. */
export function canonicalizeAttributeValue(
  value: number,
  onPrecisionLoss?: () => void,
): number;
export function canonicalizeAttributeValue(
  value: CrystalAttrValue,
  onPrecisionLoss?: () => void,
  geometryNeutralColors?: ReadonlySet<object>,
): CrystalAttrValue;
export function canonicalizeAttributeValue(
  value: CrystalAttrValue,
  onPrecisionLoss?: () => void,
  geometryNeutralColors?: ReadonlySet<object>,
): CrystalAttrValue {
  if (typeof value === 'number') {
    const rounded = canonicalNumber(value);
    if (rounded !== value) onPrecisionLoss?.();
    return rounded;
  }
  if (Array.isArray(value)) {
    return (value as readonly CrystalAttrValue[]).map((item) =>
      canonicalizeAttributeValue(item, onPrecisionLoss, geometryNeutralColors),
    );
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, CrystalAttrValue> = {};
    if (geometryNeutralColors?.has(value)) onPrecisionLoss = undefined;
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalizeAttributeValue(
        (value as Record<string, CrystalAttrValue>)[key]!,
        onPrecisionLoss,
        geometryNeutralColors,
      );
    }
    return out;
  }
  return value;
}
