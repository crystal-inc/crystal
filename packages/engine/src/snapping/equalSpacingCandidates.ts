import type { Bounds } from '../geometry/types';
import { SNAP_RELATION_EPSILON } from './collectSnapRelations';
import type { SpacingNeighbors } from './computeEqualSpacing';
import type { SnapAxis, SnapCandidate, SnapConstraints } from './types';

/** The nearest neighbours of a box (`findSpacingNeighbors` over some targets). */
export type SpacingNeighborsOf = (bounds: Bounds) => SpacingNeighbors;

/**
 * The snap that makes a moved box's gaps equal: on each axis whose nearest
 * neighbours (`neighborsOf`) lie on both sides, the box centred between them,
 * when that is within `threshold`. Only a move asks for it
 * (`constraints.equalSpacing`); a resize (free edges) never does.
 *
 * A candidate is decided where the pointer put the box, so it stands only if
 * the box is still centred where it lands (`isCentredBetweenNeighbors`, which
 * `resolveCandidateSet` checks): moving it may bring another edge nearer.
 */
export function equalSpacingCandidates(
  bounds: Bounds,
  threshold: number,
  constraints: SnapConstraints | undefined,
  neighborsOf: SpacingNeighborsOf,
): SnapCandidate[] {
  if (!constraints?.equalSpacing || constraints.freeEdges) return [];
  const around = neighborsOf(bounds);
  const candidates: SnapCandidate[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (constraints.allowedAxes && !constraints.allowedAxes.includes(axis))
      continue;
    const value = centredBetween(bounds, axis, around);
    if (value === null) continue;
    const offset = value - bounds[axis];
    if (Math.abs(offset) > threshold) continue;
    candidates.push({
      axis,
      value,
      offset,
      delta: Math.abs(offset),
      sourceId: onAxis(around, axis).before!.id,
      movingKey: axis === 'x' ? 'left' : 'top',
      targetKey: axis === 'x' ? 'left' : 'top',
      targetKind: 'object',
      equalSpacing: true,
    });
  }
  return candidates;
}

/**
 * Is `bounds` centred on `axis` between the neighbours it has there? An equal
 * gap snap is honest only where this holds for the box as it lands: a snap on
 * the other axis can bring a nearer neighbour alongside it, and the box would
 * then have moved with no mark to say why.
 */
export function isCentredBetweenNeighbors(
  bounds: Bounds,
  axis: SnapAxis,
  neighbors: SpacingNeighbors,
): boolean {
  const value = centredBetween(bounds, axis, neighbors);
  return (
    value !== null && Math.abs(value - bounds[axis]) <= SNAP_RELATION_EPSILON
  );
}

/** Where the box would sit centred between its neighbours on `axis`, if anywhere. */
function centredBetween(
  bounds: Bounds,
  axis: SnapAxis,
  neighbors: SpacingNeighbors,
): number | null {
  const { before, after } = onAxis(neighbors, axis);
  if (!before || !after) return null;
  const size = axis === 'x' ? bounds.width : bounds.height;
  const value = (before.edge + after.edge - size) / 2;
  // Two real gaps, as `computeEqualSpacing` requires to mark them.
  return value - before.edge > SNAP_RELATION_EPSILON ? value : null;
}

/** The neighbours before and after a box on one axis. */
function onAxis(neighbors: SpacingNeighbors, axis: SnapAxis) {
  return axis === 'x'
    ? { before: neighbors.left, after: neighbors.right }
    : { before: neighbors.top, after: neighbors.bottom };
}
