import type { Bounds } from '../geometry/types';
import { collectSnapRelations } from './collectSnapRelations';
import { resolveSnapCandidates } from './resolveSnapCandidates';
import type { SnapConstraints, SnapResult, SnapTarget } from './types';

export function computeSnap(
  movingBounds: Bounds,
  targets: readonly SnapTarget[],
  threshold: number,
  constraints?: SnapConstraints,
): SnapResult {
  const decision = resolveSnapCandidates(
    movingBounds,
    targets,
    threshold,
    constraints,
  );
  const bounds = {
    ...movingBounds,
    x: movingBounds.x + decision.dx,
    y: movingBounds.y + decision.dy,
  };
  return {
    x: bounds.x,
    y: bounds.y,
    guides: collectSnapRelations(bounds, targets, decision),
  };
}
