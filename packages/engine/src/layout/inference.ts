import type { Bounds } from '../geometry/types';
import { DEFAULT_LAYOUT_CONFIG } from './defaults';
import type { CrossAxisAlign, LayoutConfig, LayoutMode } from './types';

/**
 * Infer a LayoutConfig from a set of bounding boxes — used when wrapping a
 * multi-selection in a new auto-layout frame so the visual arrangement is
 * preserved as closely as possible.
 *
 * Heuristics:
 * - `mode`: horizontal if X spread ≥ Y spread, else vertical
 * - `gap`: average distance between consecutive items along the primary axis
 *   (rounded to integer, clamped to ≥ 0)
 * - `crossAxisAlign`: detected as min/center/max if all items already align
 *   to the same edge on the cross axis (within 1px tolerance), else 'min'
 */
export function inferLayoutFromBounds(bounds: readonly Bounds[]): LayoutConfig {
  if (bounds.length === 0) return { ...DEFAULT_LAYOUT_CONFIG };

  const spreadX =
    Math.max(...bounds.map((b) => b.x + b.width)) -
    Math.min(...bounds.map((b) => b.x));
  const spreadY =
    Math.max(...bounds.map((b) => b.y + b.height)) -
    Math.min(...bounds.map((b) => b.y));

  const mode: LayoutMode = spreadX >= spreadY ? 'horizontal' : 'vertical';

  const sorted = [...bounds].sort((a, b) =>
    mode === 'horizontal' ? a.x - b.x : a.y - b.y,
  );
  let totalGap = 0;
  let gapCount = 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    const gap =
      mode === 'horizontal'
        ? curr.x - (prev.x + prev.width)
        : curr.y - (prev.y + prev.height);
    if (gap >= 0) {
      totalGap += gap;
      gapCount++;
    }
  }
  const gap = gapCount > 0 ? Math.max(0, Math.round(totalGap / gapCount)) : 0;

  return {
    ...DEFAULT_LAYOUT_CONFIG,
    mode,
    crossAxisAlign: inferCrossAlign(bounds, mode),
    gap,
  };
}

function inferCrossAlign(bounds: readonly Bounds[], mode: LayoutMode): CrossAxisAlign {
  const tolerance = 1;
  const crossStart = (b: Bounds) => (mode === 'horizontal' ? b.y : b.x);
  const crossEnd = (b: Bounds) =>
    mode === 'horizontal' ? b.y + b.height : b.x + b.width;

  const minEdge = Math.min(...bounds.map(crossStart));
  const maxEdge = Math.max(...bounds.map(crossEnd));
  const centerLine = (minEdge + maxEdge) / 2;

  if (bounds.every((b) => Math.abs(crossStart(b) - minEdge) < tolerance)) return 'min';
  if (bounds.every((b) => Math.abs(crossEnd(b) - maxEdge) < tolerance)) return 'max';
  if (bounds.every((b) => Math.abs((crossStart(b) + crossEnd(b)) / 2 - centerLine) < tolerance)) {
    return 'center';
  }
  return 'min';
}

/**
 * Sort items by the primary-axis position of their bounding box.
 * Generic on item type so callers can pass IDs (with a getBounds lookup) or
 * any other keyed object.
 */
export function sortByPrimaryAxis<T>(
  items: readonly T[],
  getBounds: (item: T) => Bounds,
  mode: LayoutMode,
): T[] {
  return [...items].sort((a, b) => {
    const ba = getBounds(a);
    const bb = getBounds(b);
    return mode === 'horizontal' ? ba.x - bb.x : ba.y - bb.y;
  });
}
