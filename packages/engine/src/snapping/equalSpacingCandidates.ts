import type { Bounds } from '../geometry/types';
import type { SpacingNeighbors } from './computeEqualSpacing';
import type { SnapCandidate, SnapConstraints } from './types';

/**
 * The snap that makes a moved box's gaps equal: on each axis whose nearest
 * neighbours (`neighborsOf`) lie on both sides, the box centred between them,
 * when that is within `threshold`. Only a move asks for it
 * (`constraints.equalSpacing`); a resize (free edges) never does.
 *
 * A candidate is kept only when the centred box still has the same two
 * neighbours: moving it may bring another edge nearer (a layer it overlaps),
 * and the gaps it would equalise would then not be the gaps it shows.
 */
export function equalSpacingCandidates(
  bounds: Bounds,
  threshold: number,
  constraints: SnapConstraints | undefined,
  neighborsOf: (bounds: Bounds) => SpacingNeighbors,
): SnapCandidate[] {
  if (!constraints?.equalSpacing || constraints.freeEdges) return [];
  const around = neighborsOf(bounds);
  const candidates: SnapCandidate[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (constraints.allowedAxes && !constraints.allowedAxes.includes(axis))
      continue;
    const { before, after } = onAxis(around, axis);
    if (!before || !after) continue;
    const size = axis === 'x' ? bounds.width : bounds.height;
    const value = (before.edge + after.edge - size) / 2;
    const offset = value - bounds[axis];
    if (value <= before.edge || Math.abs(offset) > threshold) continue;
    const centred = onAxis(neighborsOf({ ...bounds, [axis]: value }), axis);
    if (
      centred.before?.edge !== before.edge ||
      centred.after?.edge !== after.edge
    )
      continue;
    candidates.push({
      axis,
      value,
      offset,
      delta: Math.abs(offset),
      sourceId: before.id,
      movingKey: axis === 'x' ? 'left' : 'top',
      targetKey: axis === 'x' ? 'left' : 'top',
      targetKind: 'object',
      equalSpacing: true,
    });
  }
  return candidates;
}

/** The neighbours before and after a box on one axis. */
function onAxis(neighbors: SpacingNeighbors, axis: 'x' | 'y') {
  return axis === 'x'
    ? { before: neighbors.left, after: neighbors.right }
    : { before: neighbors.top, after: neighbors.bottom };
}
