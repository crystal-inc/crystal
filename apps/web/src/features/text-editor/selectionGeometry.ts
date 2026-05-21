/**
 * Pure geometry helpers backing the selection-overlay plugin. Kept in a
 * separate module so the math is testable without spinning up a PM
 * `EditorView` — the plugin file consumes these and stays thin enough that
 * its only remaining concern is wiring DOM elements to view-update events.
 *
 * TODO(engine-driven-text-selection): these helpers consume `coordsAtPos`
 * output + DOM `Range.getClientRects()`. The follow-up refactor moves the
 * geometry source to the engine's laid-out text (see
 * `docs/superpowers/specs/2026-05-21-engine-driven-text-selection-design.md`
 * and `selectionDecoration.ts` top-level TODO for context). Most of this
 * file's invariants — flowing rects, same-line merge, drop-container-rects —
 * carry over but consume engine-layout positions instead of viewport pixels.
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
 * Drop the block-level bounding rects that `Range.getClientRects()` emits
 * alongside text rects when the range crosses container boundaries (PM's
 * `AllSelection` spans the contentEditable from offset 0 to its last
 * child). Two flavours show up depending on the doc shape:
 *
 *   - Single paragraph wrapped to N lines → one tall block rect that
 *     covers all wrapped lines, plus one rect per line for the text.
 *   - N paragraphs of one line each → one block rect per paragraph (each
 *     spanning the full container width), plus one text rect per
 *     paragraph. The per-paragraph block has the same height as the
 *     text — vertical-containment alone misses it.
 *
 * Two complementary signals catch both:
 *   A) Vertical containment of 2+ other rects — flags multi-line block
 *      rects whose height literally wraps multiple line rects.
 *   B) Same-line strictly-narrower horizontal containment — flags
 *      per-paragraph block rects: real text rects on a single line are
 *      adjacent (not nested), so the only rect that strictly contains
 *      another is the block bounding for that line.
 *
 * Same-line tolerance is 2px because subpixel rounding from CSS
 * `transform: scale()` on the host and mark-level `line-height` overrides
 * can shift the block and the text rect's tops by ~0.6px.
 */
export function dropContainerRects(rects: readonly Rect[]): Rect[] {
  const surviving = rects.filter((r) => {
    const rBottom = r.top + r.height;
    // Track *distinct lines* (grouped by rounded top) of contained rects so
    // stacked siblings on the same line — e.g. <ul> + <li> + <p> all
    // emitting block rects at the same top — count as one line, not three.
    // The original intent of this rule is "drop multi-line block wrappers",
    // and "multi-line" means rects at multiple vertical positions.
    const verticallyContainedLines = new Set<number>();
    for (const o of rects) {
      if (o === r) continue;
      const oBottom = o.top + o.height;
      if (o.top >= r.top && oBottom <= rBottom && r.height > o.height) {
        verticallyContainedLines.add(Math.round(o.top));
        if (verticallyContainedLines.size >= 2) return false;
      }
    }
    for (const o of rects) {
      if (o === r) continue;
      const sameLine = Math.abs(o.top - r.top) < 2;
      if (!sameLine) continue;
      const horizontallyInside =
        o.left >= r.left - 0.5 && o.left + o.width <= r.left + r.width + 0.5;
      const strictlyNarrower = o.width < r.width - 0.5;
      if (horizontallyInside && strictlyNarrower) return false;
    }
    return true;
  });
  // Dedupe stragglers: when the block rect and the text rect for the same
  // line resolve to near-identical widths (auto-both nodes where the line's
  // glyph extent equals the engine-measured node width), the strict-narrower
  // check above leaves both standing and they paint on top of each other —
  // doubling the translucent band's opacity on that line. Keep the first,
  // drop subsequent near-duplicates within ~1px on left/width and ~2px on
  // top (subpixel rounding from the host's CSS `transform: scale()`).
  const out: Rect[] = [];
  for (const r of surviving) {
    const duplicate = out.some(
      (o) =>
        Math.abs(o.top - r.top) < 2 &&
        Math.abs(o.left - r.left) < 1 &&
        Math.abs(o.width - r.width) < 1,
    );
    if (!duplicate) out.push(r);
  }
  return out;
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
