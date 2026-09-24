/**
 * Shared upper bound for authored text line limits.
 *
 * Besides keeping pathological values out of layout, this stays comfortably
 * within the signed i32 used by the render-core wire format.
 */
export const MAX_TEXT_LINES = 1_000_000;

/** Normalize untrusted/imported line limits into the canonical model range. */
export function normalizeTextMaxLines(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    return null;
  }
  return Math.min(MAX_TEXT_LINES, Math.floor(value));
}
