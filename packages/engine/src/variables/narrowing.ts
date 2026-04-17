import { isRGBA, type RGBA } from '@repo/paint';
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
