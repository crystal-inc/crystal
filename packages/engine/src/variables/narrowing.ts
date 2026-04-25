import { isRGBA, type RGBA, type Paint } from '@repo/paint';
import type { ResolvedValue } from './types';

const GRADIENT_PAINT_TYPES = new Set([
  'linear-gradient',
  'radial-gradient',
  'angular-gradient',
  'diamond-gradient',
]);

export function narrowNumber(value: ResolvedValue): number {
  if (typeof value !== 'number') throw new Error(`Expected number, got ${typeof value}`);
  return value;
}

export function narrowBoolean(value: ResolvedValue): boolean {
  if (typeof value !== 'boolean') throw new Error(`Expected boolean, got ${typeof value}`);
  return value;
}

export function narrowRGBA(value: ResolvedValue): RGBA {
  if (!isRGBA(value)) throw new Error('Expected RGBA color value');
  return value;
}

/**
 * Narrow a resolved variable value to a `Paint`. Accepts RGBA (wrapped as
 * SolidPaint) or any GradientPaint variant (passed through). Used by
 * `writeResolvedValue` so a single fill/stroke paint slot accepts both
 * `color` and `gradient` variable types.
 */
export function narrowPaint(value: ResolvedValue): Paint {
  if (isRGBA(value)) return { type: 'solid', color: value };
  if (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    GRADIENT_PAINT_TYPES.has(value.type)
  ) {
    return value as Paint;
  }
  throw new Error('Expected RGBA or GradientPaint');
}

export function narrowString(value: ResolvedValue): string {
  if (typeof value !== 'string') throw new Error(`Expected string, got ${typeof value}`);
  return value;
}

export function narrowStringOrArray(value: ResolvedValue): string | string[] {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value;
  throw new Error('Expected string or string array');
}

export function narrowNumberOrString(value: ResolvedValue): number | string {
  if (typeof value === 'number' || typeof value === 'string') return value;
  throw new Error(`Expected number or string, got ${typeof value}`);
}
