import type { AnyVariableValue, BoxShadowPart } from './types';

/**
 * True when the value carries a `source` string. Primitives always do;
 * composites do when expressed as a whole-composite reference.
 */
export function hasSource<T extends AnyVariableValue>(value: T): value is T & { source: string } {
  return 'source' in value && typeof (value as { source?: unknown }).source === 'string';
}

/**
 * True when the value carries inline `parts` (composites only — typography,
 * border, boxShadow). Composites with whole-source references return false.
 */
export function hasParts<T extends AnyVariableValue>(
  value: T,
): value is Extract<T, { parts: unknown }> {
  return 'parts' in value && (value as { parts?: unknown }).parts !== undefined;
}

/**
 * `boxShadow` parts may be a single shadow or an array of shadows. This
 * narrows the array case so the single-vs-many branches stay readable.
 */
export function isMultiShadow(
  parts: BoxShadowPart | readonly BoxShadowPart[],
): parts is readonly BoxShadowPart[] {
  return Array.isArray(parts);
}
