import { isRGBA, rgbaToHex, cssToRgba } from '@repo/paint';
import {
  type TokenValue,
  type ResolvedValue,
  containsReference,
  hasParts,
  hasSource,
} from '@repo/engine/tokens';
import { humanizeKey } from '@/shared/utils/humanizeKey';

/** Convert an TokenValue to its source text representation for editing. */
export function tokenValueToSourceText(value: TokenValue): string {
  if (hasSource(value))
    return value.type === 'color'
      ? formatColorSource(value.source)
      : value.source;
  if (hasParts(value)) {
    const parts = (value as { parts: unknown }).parts;
    return Object.entries(parts as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(
        ([k, v]) =>
          `${k}: ${k === 'color' && typeof v === 'string' ? formatColorSource(v) : v}`,
      )
      .join(', ');
  }
  return '';
}

/** Display literal colors as RGB hex while preserving authored references and expressions. */
export function formatColorSource(source: string): string {
  if (containsReference(source)) return source;
  const rgba = cssToRgba(source);
  return rgba ? rgbaToHex(rgba) : source;
}

/** Format a resolved value for display (numbers, colors, booleans, strings). */
export function formatResolved(value: ResolvedValue): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isRGBA(value)) return rgbaToHex(value);
  if (typeof value === 'object' && value !== null && 'radius' in value) {
    return `${humanizeKey(value.type)} · ${formatFieldNumber(value.radius, 3)}`;
  }
  return String(value);
}

/** Returns true if text contains a `{reference}` or `$reference` pattern. */
export function hasRefOrExpression(text: string): boolean {
  return containsReference(text);
}

/** A field number the way the numeric input displays it. */
export function formatFieldNumber(value: number, precision: number): string {
  return precision > 0
    ? String(Number(value.toFixed(precision)))
    : String(Math.round(value));
}
