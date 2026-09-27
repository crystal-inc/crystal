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
  if (typeof value === 'number') return canonicalNumber(value);
  if (Array.isArray(value)) {
    return (value as readonly CrystalAttrValue[]).map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, CrystalAttrValue> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalizeValue((value as Record<string, CrystalAttrValue>)[key]!);
    }
    return out;
  }
  return value;
}
