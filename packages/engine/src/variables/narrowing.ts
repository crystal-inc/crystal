import { isRGBA, type RGBA, type Paint } from '@repo/paint';
import type { ResolvedValue } from './types';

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
 * Narrow a resolved variable value to a `Paint`. The only variable type
 * that maps to a paint slot is `color`, which resolves to RGBA — wrapped
 * here as SolidPaint. Gradients live exclusively as Paint values inside
 * fill/stroke slots, never as variable values.
 */
export function narrowPaint(value: ResolvedValue): Paint {
  if (isRGBA(value)) return { type: 'solid', color: value };
  throw new Error('Expected RGBA color value');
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
