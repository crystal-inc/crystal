import { isRGBA, rgbaToHex } from '@repo/paint';
import { type AnyVariableValue, type ResolvedValue, containsReference } from '@repo/engine/variables';

/** Convert an AnyVariableValue to its source text representation for editing. */
export function variableValueToSourceText(value: AnyVariableValue): string {
  // Primitive value: always has source
  if ('source' in value && value.source !== undefined) return value.source;
  // Composite value with whole-composite reference
  if ('parts' in value && value.parts !== undefined) {
    const parts = value.parts;
    if (Array.isArray(parts)) {
      return `${parts.length} shadow${parts.length === 1 ? '' : 's'}`;
    }
    return Object.entries(parts as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
  }
  return '';
}

/** Format a resolved value for display (numbers, colors, booleans, strings). */
export function formatResolved(value: ResolvedValue): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000);
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  if (isRGBA(value)) return rgbaToHex(value);
  return String(value);
}

/** Returns true if text contains a `{reference}` or `$reference` pattern. */
export function hasRefOrExpression(text: string): boolean {
  return containsReference(text);
}

