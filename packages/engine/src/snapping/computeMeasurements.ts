import type { Bounds } from '../geometry/types';
import type { SnapTarget } from './types';

/**
 * One live-measurement dimension segment: the gap between the dragged box's
 * edge and the nearest neighbor / parent edge on ONE side. PURE
 * geometry in world space — the renderer projects + draws the red segment, the
 * end-ticks, and the distance number.
 *
 * `side` names the dragged box's edge the gap is measured FROM. The segment runs
 * along the perpendicular center of the overlap between the two boxes:
 *  - `left` / `right` → a HORIZONTAL segment at a shared `y`, from `x1` to `x2`.
 *  - `top` / `bottom` → a VERTICAL segment at a shared `x`, from `y1` to `y2`.
 * `distance` is the (always non-negative) pixel gap; `targetId` is the neighbor.
 */
export interface Measurement {
  side: 'left' | 'right' | 'top' | 'bottom';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distance: number;
  targetId: string;
}

/**
 * The world edges + center of a box. Mirrors `getSnapPoints` but kept local so a
 * measurement isn't coupled to the snap-point key names.
 */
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

/** The midpoint of the OVERLAP of two ranges (used to center a dimension line). */
function overlapMid(a0: number, a1: number, b0: number, b1: number): number {
  const lo = Math.max(a0, b0);
  const hi = Math.min(a1, b1);
  return (lo + hi) / 2;
}

/**
 * For the dragged box, find the nearest neighbor edge on each of its four sides
 * and emit a dimension segment + gap for each side that has one. A target
 * qualifies on a side when it has a relevant edge on the OUTSIDE of (or at) the
 * dragged box's edge AND its perpendicular span overlaps the dragged box's span:
 *
 *  - LEFT  side: a SIBLING fully to the left contributes `right` (opposite edge),
 *                a PARENT enclosing the box contributes `left` (same-side inner
 *                edge). Either way the candidate edge is `<= moving.left`; pick the
 *                LARGEST (nearest). Gap = `moving.left - edge`.
 *  - RIGHT side: candidate edge `>= moving.right`; pick the SMALLEST. Gap =
 *                `edge - moving.right`.
 *  - TOP/BOTTOM: the same logic on the vertical axis.
 *
 * `targets` are the siblings + parent from `getSnapTargets` (already excludes the
 * dragged ids + inert containers). Pure — no graph access, fully unit-tested.
 */
export function computeMeasurements(
  movingBounds: Bounds,
  targets: SnapTarget[],
  epsilon = 0.5,
): Measurement[] {
  if (targets.length === 0) return [];
  const m = edgesOf(movingBounds);
  const out: Measurement[] = [];

  // --- LEFT / RIGHT (horizontal gaps; vertical-span overlap required) ---
  let leftEdge: number | null = null;
  let leftId = '';
  let rightEdge: number | null = null;
  let rightId = '';

  // --- TOP / BOTTOM (vertical gaps; horizontal-span overlap required) ---
  let topEdge: number | null = null;
  let topId = '';
  let bottomEdge: number | null = null;
  let bottomId = '';

  for (const target of targets) {
    const t = edgesOf(target.bounds);

    // Horizontal gaps need vertical-span overlap.
    if (overlaps(m.top, m.bottom, t.top, t.bottom)) {
      // The candidate edge on the LEFT: a sibling's right edge if it sits left of
      // the box, else the parent's left edge if it encloses the box left side.
      // Skip candidates whose resulting gap is ≤ epsilon — a FLUSH neighbor
      // (gap 0) must not mask the real positive-gap measurement to a parent / next
      // sibling out, nor emit a degenerate zero-length segment (the real
      // distance is shown, not a zero to a flush neighbor).
      const leftCandidate =
        t.right <= m.left ? t.right : t.left <= m.left ? t.left : null;
      if (
        leftCandidate !== null &&
        m.left - leftCandidate > epsilon &&
        (leftEdge === null || leftCandidate > leftEdge)
      ) {
        leftEdge = leftCandidate;
        leftId = target.id;
      }
      const rightCandidate =
        t.left >= m.right ? t.left : t.right >= m.right ? t.right : null;
      if (
        rightCandidate !== null &&
        rightCandidate - m.right > epsilon &&
        (rightEdge === null || rightCandidate < rightEdge)
      ) {
        rightEdge = rightCandidate;
        rightId = target.id;
      }
    }

    // Vertical gaps need horizontal-span overlap.
    if (overlaps(m.left, m.right, t.left, t.right)) {
      const topCandidate =
        t.bottom <= m.top ? t.bottom : t.top <= m.top ? t.top : null;
      if (
        topCandidate !== null &&
        m.top - topCandidate > epsilon &&
        (topEdge === null || topCandidate > topEdge)
      ) {
        topEdge = topCandidate;
        topId = target.id;
      }
      const bottomCandidate =
        t.top >= m.bottom ? t.top : t.bottom >= m.bottom ? t.bottom : null;
      if (
        bottomCandidate !== null &&
        bottomCandidate - m.bottom > epsilon &&
        (bottomEdge === null || bottomCandidate < bottomEdge)
      ) {
        bottomEdge = bottomCandidate;
        bottomId = target.id;
      }
    }
  }

  if (leftEdge !== null) {
    const target = targets.find((t) => t.id === leftId)!;
    const y = overlapMid(
      m.top,
      m.bottom,
      target.bounds.y,
      target.bounds.y + target.bounds.height,
    );
    out.push({
      side: 'left',
      x1: leftEdge,
      y1: y,
      x2: m.left,
      y2: y,
      distance: m.left - leftEdge,
      targetId: leftId,
    });
  }
  if (rightEdge !== null) {
    const target = targets.find((t) => t.id === rightId)!;
    const y = overlapMid(
      m.top,
      m.bottom,
      target.bounds.y,
      target.bounds.y + target.bounds.height,
    );
    out.push({
      side: 'right',
      x1: m.right,
      y1: y,
      x2: rightEdge,
      y2: y,
      distance: rightEdge - m.right,
      targetId: rightId,
    });
  }
  if (topEdge !== null) {
    const target = targets.find((t) => t.id === topId)!;
    const x = overlapMid(
      m.left,
      m.right,
      target.bounds.x,
      target.bounds.x + target.bounds.width,
    );
    out.push({
      side: 'top',
      x1: x,
      y1: topEdge,
      x2: x,
      y2: m.top,
      distance: m.top - topEdge,
      targetId: topId,
    });
  }
  if (bottomEdge !== null) {
    const target = targets.find((t) => t.id === bottomId)!;
    const x = overlapMid(
      m.left,
      m.right,
      target.bounds.x,
      target.bounds.x + target.bounds.width,
    );
    out.push({
      side: 'bottom',
      x1: x,
      y1: m.bottom,
      x2: x,
      y2: bottomEdge,
      distance: bottomEdge - m.bottom,
      targetId: bottomId,
    });
  }

  return out;
}
