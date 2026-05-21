/**
 * Pure geometry helpers backing the selection-overlay plugin. Kept in a
 * separate module so the math is testable without spinning up a PM
 * `EditorView` — the plugin file consumes these and stays thin enough that
 * its only remaining concern is wiring DOM elements to view-update events.
 */

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PositionedRect {
  /** Editable-relative x of the left edge. */
  left: number;
  /** Editable-relative y of the top edge. */
  top: number;
  width: number;
  height: number;
}

/**
 * Editable-relative caret position derived from PM `coordsAtPos` output.
 * Returns `null` when the input is unusable (non-finite numbers, height
 * collapses to or below zero with no fallback supplied) so the caller can
 * skip rendering rather than emit a 0-height strip.
 */
export interface CaretGeometryInput {
  /** `coordsAtPos` return shape — viewport-relative pixel coords. */
  coords: { left: number; top: number; bottom: number };
  /** `view.dom.getBoundingClientRect()` — same viewport space. */
  editableRect: { left: number; top: number };
  /**
   * Optional minimum visible caret height. PM's `coordsAtPos` on an empty
   * paragraph occasionally returns `top === bottom` (degenerate) when the
   * editable hasn't laid out yet; the caller passes the editable's own
   * computed line-height as a fallback so the user still sees a caret on
   * the empty-doc start-of-editing case.
   */
  fallbackHeight?: number;
}

export function computeCaretRect(
  input: CaretGeometryInput,
): PositionedRect | null {
  const { coords, editableRect, fallbackHeight } = input;
  if (!Number.isFinite(coords.top) || !Number.isFinite(coords.left)) return null;
  const left = coords.left - editableRect.left;
  const top = coords.top - editableRect.top;
  const measured = coords.bottom - coords.top;
  const height = measured > 0 ? measured : fallbackHeight ?? 0;
  if (height <= 0) return null;
  return { left, top, width: 1, height };
}

/**
 * Drop rects that vertically enclose two or more other rects — those are
 * the block-level bounding boxes that `Range.getClientRects()` emits when
 * the range's start or end falls on a non-text parent (e.g. PM's
 * `AllSelection` resolves to `(contentEditable, 0)` → `(contentEditable, 1)`,
 * and the browser then includes the paragraph's full block rect alongside
 * the per-line rects). Without this pass the block rect is treated as the
 * first "line" by the flowing-extension rules and selection paints a
 * full-bounds band on top of the real lines.
 *
 * "Vertically encloses" is the unambiguous signal: a real line rect's
 * `[top, bottom]` interval is at most one line tall and never strictly
 * contains another line's interval. A container box, by definition,
 * contains every line it wraps.
 */
export function dropContainerRects(rects: readonly Rect[]): Rect[] {
  return rects.filter((r) => {
    const rBottom = r.top + r.height;
    let contained = 0;
    for (const o of rects) {
      if (o === r) continue;
      const oBottom = o.top + o.height;
      // Strictly contained: o's interval lies inside r's AND r is taller
      // (equal-height same-top siblings on the same line don't trip this).
      if (o.top >= r.top && oBottom <= rBottom && r.height > o.height) {
        contained++;
        if (contained >= 2) return false;
      }
    }
    return true;
  });
}

/**
 * Merge rects that sit on the same visual line into a single span (left =
 * min, right = max). Selection crossings of styled marks emit multiple
 * `DOMRect`s per line (one per mark span); without merging, the per-line
 * flowing-extension rules treat every fragment as a standalone line and
 * apply edge-extension in the wrong places.
 *
 * "Same line" = `top` matches within 1px (subpixel rounding tolerance) AND
 * `height` matches exactly (real line-height differences would be larger
 * than rounding error).
 */
export function mergeSameLineRects(rects: readonly Rect[]): Rect[] {
  const merged: Rect[] = [];
  for (const r of rects) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.top - r.top) < 1 && last.height === r.height) {
      const left = Math.min(last.left, r.left);
      const right = Math.max(last.left + last.width, r.left + r.width);
      last.left = left;
      last.width = right - left;
      continue;
    }
    merged.push({ left: r.left, top: r.top, width: r.width, height: r.height });
  }
  return merged;
}

/**
 * Apply per-line flowing-extension rules to a list of merged line-rects.
 * Output coords are editable-relative.
 *
 *   single line     → natural bounds
 *   first of N      → selection-start → editable.right
 *   middle of N     → editable.left  → editable.right (full width)
 *   last of N       → editable.left  → selection-end
 *
 * `editableRect` is the editable's `getBoundingClientRect()` — same
 * viewport space as the input rects. The output is overlay-relative
 * (caller mounts the overlay at the editable's bounds).
 */
export function computeFlowingRects(
  rects: readonly Rect[],
  editableRect: { left: number; right: number; top: number; width: number },
): PositionedRect[] {
  const out: PositionedRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]!;
    const isFirst = i === 0;
    const isLast = i === rects.length - 1;

    let left: number;
    let width: number;
    if (rects.length === 1) {
      left = r.left - editableRect.left;
      width = r.width;
    } else if (isFirst) {
      left = r.left - editableRect.left;
      width = editableRect.right - r.left;
    } else if (isLast) {
      left = 0;
      width = r.left + r.width - editableRect.left;
    } else {
      left = 0;
      width = editableRect.width;
    }

    const top = r.top - editableRect.top;
    out.push({ left, top, width, height: r.height });
  }
  return out;
}
