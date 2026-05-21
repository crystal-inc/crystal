import type { LayoutResult } from './types';
import { lineStartX } from './layout';
import { mapPMPosToLayout } from './caretPosition';

/**
 * One node-local rectangle covering part of a selection. Multi-line selections
 * fan out into N rects — one per line touched — clipped to actual glyph bounds
 * so the highlight wraps the letters, not the container.
 */
export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Width of the marker rendered on an otherwise-empty line covered by a
 * non-collapsed selection — small enough to look like a thin caret-band, wide
 * enough to be visible.
 */
const EMPTY_LINE_SELECTION_MARKER_PX = 4;

/**
 * Build node-local selection rectangles for the ProseMirror range `[from, to]`.
 * Returns one rectangle per visible line the range touches, with widths
 * clipped to the laid-out glyph bounds on each line. Collapsed selections
 * return `[]` — caret rendering handles that case.
 */
export function buildSelectionRects(
  from: number,
  to: number,
  layout: LayoutResult,
  boxWidth: number,
): SelectionRect[] {
  if (from === to) return [];
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);

  const rects: SelectionRect[] = [];
  for (const line of layout.lines) {
    if (hi <= line.pmStart) break;
    if (lo >= line.pmEnd && line.runs.length > 0) continue;
    // Empty lines have pmStart === pmEnd; include them when the selection
    // strictly straddles that point.
    if (line.runs.length === 0 && (lo > line.pmStart || hi < line.pmStart)) continue;

    if (line.runs.length === 0) {
      rects.push({
        x: lineStartX(line, boxWidth),
        y: line.y,
        width: EMPTY_LINE_SELECTION_MARKER_PX,
        height: line.height,
      });
      continue;
    }

    const clampedFrom = Math.max(lo, line.pmStart);
    const clampedTo = Math.min(hi, line.pmEnd);
    const fromCaret = mapPMPosToLayout(clampedFrom, layout, boxWidth, null);
    const toCaret = mapPMPosToLayout(clampedTo, layout, boxWidth, null);
    rects.push({
      x: fromCaret.x,
      y: line.y,
      width: Math.max(0, toCaret.x - fromCaret.x),
      height: line.height,
    });
  }
  return rects;
}
