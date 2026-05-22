import type { LayoutResult } from './types';
import { locatePMPosAtInline } from './caretPosition';
import { physicalToLogical } from './logicalToPhysical';

/**
 * Map a screen-space point to node-local pre-physical coordinates. The
 * caller composes this from the world transform + viewport + rotation:
 *
 *   local = R(-rot) · S(1/viewportScale) · (screen - screenOrigin)
 *
 * Replaces the previous axis-aligned `hostRect` + `scale` API which only
 * worked for non-rotated text nodes — `getBoundingClientRect()` returns
 * an AABB of the rotated element, so its `.left/.top/.width` are
 * meaningless once the host carries a non-zero CSS `rotate(...)`.
 */
export type ScreenToLocal = (
  screenX: number,
  screenY: number,
) => { localX: number; localY: number };

export interface ScreenPosToPMPosOptions {
  screenX: number;
  screenY: number;
  layout: LayoutResult;
  /**
   * Converts a screen-space pointer position into node-local pre-physical
   * coordinates (inline/block axes after rotation + viewport-scale
   * inversion). See {@link ScreenToLocal}.
   */
  screenToLocal: ScreenToLocal;
  /**
   * Inline-axis size of the **text node's box** — `transform.width` for
   * horizontal writing modes. NOT the laid-out content size
   * (`layout.inlineSize`). The two diverge whenever the content is narrower
   * than the box: centered/right-aligned (and future RTL/vertical) layouts
   * shift line content by `(box - content) / 2` (center) or `box - content`
   * (right), so the inline-axis math needs the same reference width the
   * caret renderer uses (`lineStartX(line, boxWidth)`). Using the content
   * size collapses the centering offset to zero and the click maps to the
   * wrong glyph.
   */
  containerInlineSize: number;
}

/**
 * Replace non-finite (NaN / ±Infinity) numbers with `fallback`. The hit-test
 * pipeline reads coords from DOM `getBoundingClientRect` and pointer events —
 * both can momentarily report NaN in degenerate browser states (display:none,
 * detached node, race during teardown). Without sanitising at the boundary, a
 * NaN propagates through every subtraction/division and lands as a NaN PM
 * position — which PM treats as document-start, silently snapping the caret.
 */
function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function screenPosToPMPos(opts: ScreenPosToPMPosOptions): number {
  const { layout } = opts;
  const screenX = finiteOr(opts.screenX, 0);
  const screenY = finiteOr(opts.screenY, 0);

  const local = opts.screenToLocal(screenX, screenY);
  const physicalX = finiteOr(local.localX, 0);
  const physicalY = finiteOr(local.localY, 0);

  const logical = physicalToLogical({
    x: physicalX,
    y: physicalY,
    writingMode: layout.writingMode,
    containerInlineSize: opts.containerInlineSize,
  });
  const localInline = logical.inlineStart;
  const localBlock = logical.blockStart;

  if (layout.lines.length === 0) return 0;

  // Find line by block-axis. Clamp to first/last when outside.
  let lineIndex = -1;
  let belowAllLines = false;
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i]!;
    if (localBlock < line.blockStart + line.blockSize) {
      lineIndex = i;
      break;
    }
  }
  if (lineIndex < 0) {
    lineIndex = layout.lines.length - 1;
    belowAllLines = true;
  }

  const line = layout.lines[lineIndex]!;

  // When the click is past the end of the laid-out content, snap to the
  // last line's trailing position — clicking in the empty space below the
  // text places the caret at the document end (typical text-editor UX).
  if (belowAllLines) return line.pmEnd;

  return locatePMPosAtInline({
    line,
    targetInlineStart: localInline,
    containerInlineSize: opts.containerInlineSize,
  });
}

/**
 * Internal convenience for the common axis-aligned case (no rotation):
 * builds the `screenToLocal` callback that inverts a CSS `translate(left,
 * top) scale(scale)` transform with `transform-origin: 0 0`.
 *
 * Production callers that need rotation support compose their own
 * `screenToLocal` from the engine's world transform + viewport state.
 * This helper exists so unit tests (and any future axis-aligned callers)
 * don't have to re-derive the math.
 */
export function axisAlignedScreenToLocal(
  hostLeft: number,
  hostTop: number,
  scale: number,
): ScreenToLocal {
  const safeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
  const safeLeft = Number.isFinite(hostLeft) ? hostLeft : 0;
  const safeTop = Number.isFinite(hostTop) ? hostTop : 0;
  return (screenX, screenY) => ({
    localX: (screenX - safeLeft) / safeScale,
    localY: (screenY - safeTop) / safeScale,
  });
}
