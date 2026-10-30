export const MAX_FOCUS_WIDTH = 16384;

/** Preview CSS pixels; invalid input leaves the current view untouched. */
export function normalizeFocusWidth(width: number): number | null {
  return Number.isFinite(width)
    ? Math.min(MAX_FOCUS_WIDTH, Math.max(1, Math.round(width)))
    : null;
}
