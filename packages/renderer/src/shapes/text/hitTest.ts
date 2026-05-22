import type { LayoutResult } from './types';
import { locatePMPosAtInline } from './caretPosition';
import { physicalToLogical } from './logicalToPhysical';

export interface HostRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ScreenPosToPMPosOptions {
  screenX: number;
  screenY: number;
  layout: LayoutResult;
  hostRect: HostRect;
  /** CSS transform scale on the host (viewport zoom). */
  scale: number;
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
  const hostLeft = finiteOr(opts.hostRect.left, 0);
  const hostTop = finiteOr(opts.hostRect.top, 0);
  const safeScale = opts.scale > 0 && Number.isFinite(opts.scale) ? opts.scale : 1;

  const physicalX = (screenX - hostLeft) / safeScale;
  const physicalY = (screenY - hostTop) / safeScale;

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
