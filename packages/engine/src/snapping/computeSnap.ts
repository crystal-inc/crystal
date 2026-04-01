import type { Bounds } from '../geometry/types';
import type { SnapTarget, SnapResult, SnapLine, SnapAxis } from './types';
import { getSnapPoints } from './getSnapPoints';

interface SnapCandidate {
  axis: SnapAxis;
  value: number;
  delta: number;
  offset: number;
  sourceId: string;
}

const X_KEYS = ['left', 'right', 'centerX'] as const;
const Y_KEYS = ['top', 'bottom', 'centerY'] as const;

export function computeSnap(
  movingBounds: Bounds,
  siblings: SnapTarget[],
  threshold: number,
): SnapResult {
  if (siblings.length === 0) {
    return { x: movingBounds.x, y: movingBounds.y, guides: [] };
  }

  const movingPts = getSnapPoints(movingBounds);
  const candidates: SnapCandidate[] = [];

  for (const sibling of siblings) {
    const sibPts = getSnapPoints(sibling.bounds);

    for (const mk of X_KEYS) {
      for (const sk of X_KEYS) {
        const delta = Math.abs(movingPts[mk] - sibPts[sk]);
        if (delta <= threshold) {
          candidates.push({
            axis: 'x',
            value: sibPts[sk],
            delta,
            offset: sibPts[sk] - movingPts[mk],
            sourceId: sibling.id,
          });
        }
      }
    }

    for (const mk of Y_KEYS) {
      for (const sk of Y_KEYS) {
        const delta = Math.abs(movingPts[mk] - sibPts[sk]);
        if (delta <= threshold) {
          candidates.push({
            axis: 'y',
            value: sibPts[sk],
            delta,
            offset: sibPts[sk] - movingPts[mk],
            sourceId: sibling.id,
          });
        }
      }
    }
  }

  let bestX: SnapCandidate | null = null;
  let bestY: SnapCandidate | null = null;

  for (const c of candidates) {
    if (c.axis === 'x' && (bestX === null || c.delta < bestX.delta)) {
      bestX = c;
    }
    if (c.axis === 'y' && (bestY === null || c.delta < bestY.delta)) {
      bestY = c;
    }
  }

  const guides: SnapLine[] = [];
  let snapX = movingBounds.x;
  let snapY = movingBounds.y;

  if (bestX !== null) {
    snapX = movingBounds.x + bestX.offset;
    const seen = new Set<string>();
    for (const c of candidates) {
      if (c.axis === 'x' && c.delta === bestX.delta && c.offset === bestX.offset) {
        const key = `${c.value}:${c.sourceId}`;
        if (!seen.has(key)) {
          seen.add(key);
          guides.push({ axis: 'x', value: c.value, sourceId: c.sourceId });
        }
      }
    }
  }

  if (bestY !== null) {
    snapY = movingBounds.y + bestY.offset;
    const seen = new Set<string>();
    for (const c of candidates) {
      if (c.axis === 'y' && c.delta === bestY.delta && c.offset === bestY.offset) {
        const key = `${c.value}:${c.sourceId}`;
        if (!seen.has(key)) {
          seen.add(key);
          guides.push({ axis: 'y', value: c.value, sourceId: c.sourceId });
        }
      }
    }
  }

  return { x: snapX, y: snapY, guides };
}
