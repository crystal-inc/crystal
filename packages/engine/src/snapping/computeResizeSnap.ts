import type { Bounds } from '../geometry/types';
import type {
  SnapTarget,
  FreeEdges,
  ResizeSnapResult,
  SnapConstraints,
} from './types';
import { resolveSnapCandidates } from './resolveSnapCandidates';
import { collectSnapRelations } from './collectSnapRelations';
import { getSnapPoints } from './getSnapPoints';

export function computeResizeSnap(
  resizedBounds: Bounds,
  freeEdges: FreeEdges,
  targets: SnapTarget[],
  threshold: number,
  coupling: 'free' | 'uniform' = 'free',
  minimumSize?: SnapConstraints['minimumSize'],
): ResizeSnapResult {
  const movingPts = getSnapPoints(resizedBounds);
  const decision = resolveSnapCandidates(resizedBounds, targets, threshold, {
    freeEdges,
    resizeCoupling: coupling,
    minimumSize,
  });
  const bestX = decision.matches.find((m) => m.axis === 'x') ?? null;
  const bestY = decision.matches.find((m) => m.axis === 'y') ?? null;

  const bounds: Bounds = { ...resizedBounds };
  const bothX = freeEdges.left && freeEdges.right;
  const bothY = freeEdges.top && freeEdges.bottom;

  if (bestX !== null) {
    const snapV = bestX.value;
    const centerX = movingPts.centerX;

    if (bestX.movingKey === 'right' && !bothX) {
      bounds.width = snapV - bounds.x;
    } else if (bestX.movingKey === 'right' && bothX) {
      const halfWidth = snapV - centerX;
      bounds.x = centerX - halfWidth;
      bounds.width = halfWidth * 2;
    } else if (bestX.movingKey === 'left' && !bothX) {
      bounds.width += bounds.x - snapV;
      bounds.x = snapV;
    } else if (bestX.movingKey === 'left' && bothX) {
      const halfWidth = centerX - snapV;
      bounds.x = snapV;
      bounds.width = halfWidth * 2;
    } else if (bestX.movingKey === 'centerX') {
      const shift = snapV - centerX;
      bounds.x += shift;
    }
  }

  if (bestY !== null) {
    const snapV = bestY.value;
    const centerY = movingPts.centerY;

    if (bestY.movingKey === 'bottom' && !bothY) {
      bounds.height = snapV - bounds.y;
    } else if (bestY.movingKey === 'bottom' && bothY) {
      const halfHeight = snapV - centerY;
      bounds.y = centerY - halfHeight;
      bounds.height = halfHeight * 2;
    } else if (bestY.movingKey === 'top' && !bothY) {
      bounds.height += bounds.y - snapV;
      bounds.y = snapV;
    } else if (bestY.movingKey === 'top' && bothY) {
      const halfHeight = centerY - snapV;
      bounds.y = snapV;
      bounds.height = halfHeight * 2;
    } else if (bestY.movingKey === 'centerY') {
      const shift = snapV - centerY;
      bounds.y += shift;
    }
  }

  return { bounds, guides: collectSnapRelations(bounds, targets, decision) };
}
