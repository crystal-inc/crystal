import type { Bounds } from '../geometry/types';
import { SNAP_RELATION_EPSILON } from './collectSnapRelations';
import type { SnapTarget } from './types';

/**
 * One equal-spacing dimension segment: a matched red gap segment between the
 * dragged box and a neighbor, emitted in
 * PAIRS when the dragged box's two opposing gaps on an axis equalize during a
 * drag. PURE geometry in world space; the renderer projects + draws the red
 * segment plus a small `=` marker (the `equal` flag) at the midpoint.
 *
 * Like `Measurement`, a horizontal segment (X-axis gap) shares a `y` (`y1===y2`)
 * and a vertical segment (Y-axis gap) shares an `x` (`x1===x2`). `distance` is
 * the (non-negative) matched gap; `targetId` is the neighbor the gap measures to.
 */
export interface EqualSpacingSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distance: number;
  targetId: string;
  /** Always `true` here: kept explicit so collect/wire mapping stays obvious. */
  equal: boolean;
}

interface Edges {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function edgesOf(b: Bounds): Edges {
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
}

/** Do two `[a0,a1]` / `[b0,b1]` ranges overlap (touching counts)? */
function overlaps(a0: number, a1: number, b0: number, b1: number): boolean {
  return a0 <= b1 && b0 <= a1;
}

/** The midpoint of the OVERLAP of two ranges (centers a dimension line). */
function overlapMid(a0: number, a1: number, b0: number, b1: number): number {
  return (Math.max(a0, b0) + Math.min(a1, b1)) / 2;
}

/** A located neighbor edge: the candidate edge value, the gap, and the id. */
export interface NeighborGap {
  readonly edge: number;
  readonly gap: number;
  readonly id: string;
}

/** The nearest neighbour edge on each side of a box, where it has one. */
export interface SpacingNeighbors {
  readonly left: NeighborGap | null;
  readonly right: NeighborGap | null;
  readonly top: NeighborGap | null;
  readonly bottom: NeighborGap | null;
}

/**
 * On each side of `movingBounds`, the nearest edge of a target that overlaps it
 * across that axis (touching counts): a sibling's facing edge, else the same
 * side of a target that encloses it along the axis (its parent). A target that
 * only partly overlaps the box on the axis is no neighbour on either side: its
 * edges are not a gap the box could be centred in. The gap is never negative.
 */
export function findSpacingNeighbors(
  movingBounds: Bounds,
  targets: readonly SnapTarget[],
): SpacingNeighbors {
  const m = edgesOf(movingBounds);
  let left: NeighborGap | null = null;
  let right: NeighborGap | null = null;
  let top: NeighborGap | null = null;
  let bottom: NeighborGap | null = null;

  for (const t of targets) {
    const e = edgesOf(t.bounds);

    if (overlaps(m.top, m.bottom, e.top, e.bottom)) {
      // LEFT side: a sibling right edge left of the box, else the left edge
      // of a target enclosing it across x (its parent).
      const lEdge =
        e.right <= m.left
          ? e.right
          : e.left <= m.left && e.right >= m.right
            ? e.left
            : null;
      if (lEdge !== null && (left === null || lEdge > left.edge)) {
        left = { edge: lEdge, gap: m.left - lEdge, id: t.id };
      }
      const rEdge =
        e.left >= m.right
          ? e.left
          : e.right >= m.right && e.left <= m.left
            ? e.right
            : null;
      if (rEdge !== null && (right === null || rEdge < right.edge)) {
        right = { edge: rEdge, gap: rEdge - m.right, id: t.id };
      }
    }

    if (overlaps(m.left, m.right, e.left, e.right)) {
      const tEdge =
        e.bottom <= m.top
          ? e.bottom
          : e.top <= m.top && e.bottom >= m.bottom
            ? e.top
            : null;
      if (tEdge !== null && (top === null || tEdge > top.edge)) {
        top = { edge: tEdge, gap: m.top - tEdge, id: t.id };
      }
      const bEdge =
        e.top >= m.bottom
          ? e.top
          : e.bottom >= m.bottom && e.top <= m.top
            ? e.bottom
            : null;
      if (bEdge !== null && (bottom === null || bEdge < bottom.edge)) {
        bottom = { edge: bEdge, gap: bEdge - m.bottom, id: t.id };
      }
    }
  }
  return { left, right, top, bottom };
}

/** How far apart two gaps may be and still be marked equal, per axis. */
export type EqualSpacingTolerance =
  number | Readonly<Record<'x' | 'y', number>>;

/**
 * Detect equal spacing around a dragged box: on each axis, find the nearest
 * neighbor gap on BOTH sides (`findSpacingNeighbors`) and, when both sides have
 * a non-zero gap that matches within `epsilon` (per axis when it differs), emit
 * the matched pair of segments (both flagged `equal`). This is the canonical
 * equal-spacing cue: the dragged box centered between two siblings so its two
 * gaps become equal.
 *
 * `targets` are the siblings + parent from `getSnapTargets` (already excludes the
 * dragged ids + inert containers). Pure: no graph access, fully unit-tested.
 */
export function computeEqualSpacing(
  movingBounds: Bounds,
  targets: SnapTarget[],
  epsilon: EqualSpacingTolerance = 0.5,
): EqualSpacingSegment[] {
  if (targets.length === 0) return [];
  const m = edgesOf(movingBounds);
  const out: EqualSpacingSegment[] = [];
  const { left, right, top, bottom } = findSpacingNeighbors(
    movingBounds,
    targets,
  );
  const epsilonX = typeof epsilon === 'number' ? epsilon : epsilon.x;
  const epsilonY = typeof epsilon === 'number' ? epsilon : epsilon.y;

  // A pair needs two real gaps (a touching neighbour is no gap) that match
  // within the tolerance. The tolerance does not set how small a gap may be:
  // an equal-gap snap centres the box in whatever room there is, and a write
  // that rounds it widens the tolerance, so either would hide the marks of a
  // snap that was made.
  // Horizontal pair: both gaps present, non-zero, equal within epsilonX.
  if (
    left !== null &&
    right !== null &&
    left.gap > SNAP_RELATION_EPSILON &&
    right.gap > SNAP_RELATION_EPSILON &&
    Math.abs(left.gap - right.gap) <= epsilonX
  ) {
    const lt = targets.find((t) => t.id === left.id)!;
    const ly = overlapMid(
      m.top,
      m.bottom,
      lt.bounds.y,
      lt.bounds.y + lt.bounds.height,
    );
    out.push({
      x1: left.edge,
      y1: ly,
      x2: m.left,
      y2: ly,
      distance: left.gap,
      targetId: left.id,
      equal: true,
    });
    const rt = targets.find((t) => t.id === right.id)!;
    const ry = overlapMid(
      m.top,
      m.bottom,
      rt.bounds.y,
      rt.bounds.y + rt.bounds.height,
    );
    out.push({
      x1: m.right,
      y1: ry,
      x2: right.edge,
      y2: ry,
      distance: right.gap,
      targetId: right.id,
      equal: true,
    });
  }

  // Vertical pair.
  if (
    top !== null &&
    bottom !== null &&
    top.gap > SNAP_RELATION_EPSILON &&
    bottom.gap > SNAP_RELATION_EPSILON &&
    Math.abs(top.gap - bottom.gap) <= epsilonY
  ) {
    const tt = targets.find((t) => t.id === top.id)!;
    const tx = overlapMid(
      m.left,
      m.right,
      tt.bounds.x,
      tt.bounds.x + tt.bounds.width,
    );
    out.push({
      x1: tx,
      y1: top.edge,
      x2: tx,
      y2: m.top,
      distance: top.gap,
      targetId: top.id,
      equal: true,
    });
    const bt = targets.find((t) => t.id === bottom.id)!;
    const bx = overlapMid(
      m.left,
      m.right,
      bt.bounds.x,
      bt.bounds.x + bt.bounds.width,
    );
    out.push({
      x1: bx,
      y1: m.bottom,
      x2: bx,
      y2: bottom.edge,
      distance: bottom.gap,
      targetId: bottom.id,
      equal: true,
    });
  }

  return out;
}
