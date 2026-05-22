import type { LayoutResult } from './types';
import { mapPMPosToLayout } from './caretPosition';
import { lineStartX } from './layout';

const EMPTY_PARAGRAPH_MARKER_WIDTH = 4;

/**
 * One node-local rectangle covering part of a selection. Coordinates use the
 * logical-axis vocabulary — the caller composes the writing-mode → physical
 * rotation when emitting to the DOM/canvas.
 */
export interface SelectionRect {
  /** Inline-axis offset within the line's content box (logical). */
  inlineStart: number;
  /** Block-axis offset of the line top (logical, node-local). */
  blockStart: number;
  /** Inline-axis size of the rect. */
  inlineSize: number;
  /** Block-axis size of the rect — usually the line's block size. */
  blockSize: number;
  /**
   * True when the rect is the thin stub rendered on an otherwise-empty
   * paragraph that the selection crosses. Lets the renderer style it
   * differently (a thin caret-band vs a full highlight).
   */
  isEmptyMarker: boolean;
}

export interface BuildSelectionRectsOptions {
  from: number;
  to: number;
  layout: LayoutResult;
  containerInlineSize: number;
  /** When true (default), non-last lines extend to container's inline-end. */
  flowExtension?: boolean;
}

/**
 * Build node-local selection rectangles for the ProseMirror range `[from, to]`.
 * Returns one rectangle per line the range touches. Non-last lines optionally
 * extend to the container's inline-end (flow extension) — the default matches
 * the editor's selection-band aesthetic where wrapped lines highlight to the
 * edge. Collapsed selections return `[]` — caret rendering handles that case.
 *
 * Empty paragraphs that the selection crosses receive a thin marker rect
 * (`isEmptyMarker: true`) so the highlight remains visible.
 */
export function buildSelectionRects(opts: BuildSelectionRectsOptions): SelectionRect[] {
  const { from, to, layout, containerInlineSize, flowExtension = true } = opts;
  if (from === to) return [];

  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const rects: SelectionRect[] = [];

  // Identify first/last lines in the selection range — determines flow-extension.
  let firstSelectedLine = -1;
  let lastSelectedLine = -1;
  for (let i = 0; i < layout.lines.length; i++) {
    const line = layout.lines[i]!;
    if (line.pmEnd < lo) continue;
    if (line.pmStart > hi) break;
    if (firstSelectedLine < 0) firstSelectedLine = i;
    lastSelectedLine = i;
  }
  if (firstSelectedLine < 0) return [];

  for (let i = firstSelectedLine; i <= lastSelectedLine; i++) {
    const line = layout.lines[i]!;

    // Empty paragraph marker — line has no runs (or only zero-width runs).
    if (line.runs.length === 0 || line.runs.every((r) => r.inlineSize === 0)) {
      rects.push({
        inlineStart: lineStartX(line, containerInlineSize),
        blockStart: line.blockStart,
        inlineSize: EMPTY_PARAGRAPH_MARKER_WIDTH,
        blockSize: line.blockSize,
        isEmptyMarker: true,
      });
      continue;
    }

    const segmentLo = Math.max(lo, line.pmStart);
    const segmentHi = Math.min(hi, line.pmEnd);

    const startCaret = mapPMPosToLayout({
      pmPos: segmentLo,
      layout,
      containerInlineSize,
      storedMarks: null,
    });
    const endCaret = mapPMPosToLayout({
      pmPos: segmentHi,
      layout,
      containerInlineSize,
      storedMarks: null,
    });

    const naturalEnd = endCaret.inlineStart;
    const extendToEdge = flowExtension && i !== lastSelectedLine;
    const inlineEnd = extendToEdge ? containerInlineSize : naturalEnd;

    rects.push({
      inlineStart: startCaret.inlineStart,
      blockStart: line.blockStart,
      inlineSize: Math.max(0, inlineEnd - startCaret.inlineStart),
      blockSize: line.blockSize,
      isEmptyMarker: false,
    });
  }

  return rects;
}
