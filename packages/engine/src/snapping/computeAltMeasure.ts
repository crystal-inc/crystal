import type { Bounds } from '../geometry/types';

/**
 * One Alt/Option measure-on-hover dimension line: with a node selected,
 * holding Alt and hovering another node draws red H + V dimension lines showing the
 * bounding-box distances between the two AABBs. PURE world geometry — the renderer
 * projects + draws the red segment, the end-ticks, and the distance number.
 *
 * A horizontal gap is a segment at a shared `y` (`y1===y2`); a vertical gap is a
 * segment at a shared `x` (`x1===x2`). `distance` is the non-negative pixel gap.
 * Both end-ticks are set (the dimension lines are capped at both boxes).
 */
export interface AltMeasureLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distance: number;
  startTick: boolean;
  endTick: boolean;
}

interface Edges {
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerX: number;
  centerY: number;
}

function edgesOf(b: Bounds): Edges {
  return {
    left: b.x,
    right: b.x + b.width,
    top: b.y,
    bottom: b.y + b.height,
    centerX: b.x + b.width / 2,
    centerY: b.y + b.height / 2,
  };
}

/** Do two `[a0,a1]` / `[b0,b1]` ranges overlap (touching counts)? */
function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 <= b1 && b0 <= a1;
}

/** The midpoint of the OVERLAP of two ranges. */
function overlapMid(a0: number, a1: number, b0: number, b1: number): number {
  return (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
}

/**
 * Compute the Alt-measure H + V dimension lines between the SELECTED node's box and
 * the HOVERED node's box (the hovered/nested box is an INPUT — resolving WHICH node
 * is the nested Cmd/Ctrl target under the cursor is a hit-test / gesture-layer
 * concern, deferred to 7e). Emits at most one horizontal and one vertical line:
 *
 *  - H line: present only when the boxes do NOT overlap horizontally. It spans the
 *    X gap (selected.right→hovered.left when hovered is to the right, else
 *    hovered.right→selected.left), at a shared `y` = the vertical-overlap center
 *    when they overlap vertically, else the selected box's vertical center.
 *  - V line: symmetric on the vertical axis.
 *
 * When the boxes overlap on BOTH axes (intersecting / one contains the other),
 * there's no positive gap to show → returns []. Pure, fully unit-tested.
 */
export function computeAltMeasure(
  selectedBounds: Bounds,
  hoveredBounds: Bounds,
): AltMeasureLine[] {
  const s = edgesOf(selectedBounds);
  const h = edgesOf(hoveredBounds);
  const out: AltMeasureLine[] = [];

  const overlapX = overlaps(s.left, s.right, h.left, h.right);
  const overlapY = overlaps(s.top, s.bottom, h.top, h.bottom);

  // -- Horizontal gap (only when there's clear space on the X axis) ------------
  if (!overlapX) {
    const y = overlapY
      ? overlapMid(s.top, s.bottom, h.top, h.bottom)
      : s.centerY;
    if (h.left >= s.right) {
      out.push({
        x1: s.right,
        y1: y,
        x2: h.left,
        y2: y,
        distance: h.left - s.right,
        startTick: true,
        endTick: true,
      });
    } else {
      out.push({
        x1: h.right,
        y1: y,
        x2: s.left,
        y2: y,
        distance: s.left - h.right,
        startTick: true,
        endTick: true,
      });
    }
  }

  // -- Vertical gap ------------------------------------------------------------
  if (!overlapY) {
    const x = overlapX
      ? overlapMid(s.left, s.right, h.left, h.right)
      : s.centerX;
    if (h.top >= s.bottom) {
      out.push({
        x1: x,
        y1: s.bottom,
        x2: x,
        y2: h.top,
        distance: h.top - s.bottom,
        startTick: true,
        endTick: true,
      });
    } else {
      out.push({
        x1: x,
        y1: h.bottom,
        x2: x,
        y2: s.top,
        distance: s.top - h.bottom,
        startTick: true,
        endTick: true,
      });
    }
  }

  return out;
}
