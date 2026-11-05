import type { TokenValue } from './types';

/**
 * True when the value carries a `source` string. Primitives always do;
 * composites do when expressed as a whole-composite reference.
 */
export function hasSource<T extends TokenValue>(
  value: T,
): value is T & { source: string } {
  return (
    'source' in value &&
    typeof (value as { source?: unknown }).source === 'string'
  );
}

/**
 * True when the value carries inline `parts` (composites only — typography,
 * stroke, effect). Composites with whole-source references return false.
 */
export function hasParts<T extends TokenValue>(
  value: T,
): value is Extract<T, { parts: unknown }> {
  return 'parts' in value && (value as { parts?: unknown }).parts !== undefined;
}
