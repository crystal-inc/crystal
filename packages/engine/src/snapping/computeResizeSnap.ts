import type { Bounds, HandlePosition } from '../geometry/types';
import type { SnapTarget, SnapLine, SnapAxis } from './types';
import type { SnapPoints } from './getSnapPoints';
import { getSnapPoints } from './getSnapPoints';

export interface FreeEdges {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}

export interface ResizeSnapResult {
  bounds: Bounds;
  guides: SnapLine[];
}

export function getFreeEdges(handle: HandlePosition, alt: boolean): FreeEdges {
  let left = handle.includes('w');
  let right = handle.includes('e');
  let top = handle.includes('n');
  let bottom = handle.includes('s');

  if (alt) {
    if (left || right) {
      left = true;
      right = true;
    }
    if (top || bottom) {
      top = true;
      bottom = true;
    }
  }

  return { left, right, top, bottom };
}

type XKey = 'left' | 'right' | 'centerX';
type YKey = 'top' | 'bottom' | 'centerY';

interface ResizeCandidate {
  axis: SnapAxis;
  value: number;
  delta: number;
  movingKey: string;
  sourceId: string;
}

const X_TARGET_KEYS: XKey[] = ['left', 'right', 'centerX'];
const Y_TARGET_KEYS: YKey[] = ['top', 'bottom', 'centerY'];

export function computeResizeSnap(
  resizedBounds: Bounds,
  freeEdges: FreeEdges,
  targets: SnapTarget[],
  threshold: number,
): ResizeSnapResult {
  if (targets.length === 0) {
    return { bounds: { ...resizedBounds }, guides: [] };
  }

  const movingPts = getSnapPoints(resizedBounds);

  // Determine which keys to check per axis
  const xKeys: XKey[] = [];
  if (freeEdges.right) xKeys.push('right');
  if (freeEdges.left) xKeys.push('left');
  if (freeEdges.left && freeEdges.right) xKeys.push('centerX');

  const yKeys: YKey[] = [];
  if (freeEdges.bottom) yKeys.push('bottom');
  if (freeEdges.top) yKeys.push('top');
  if (freeEdges.top && freeEdges.bottom) yKeys.push('centerY');

  const candidates: ResizeCandidate[] = [];

  for (const target of targets) {
    const tPts = getSnapPoints(target.bounds);

    for (const mk of xKeys) {
      for (const tk of X_TARGET_KEYS) {
        const delta = Math.abs(movingPts[mk] - tPts[tk]);
        if (delta <= threshold) {
          candidates.push({
            axis: 'x',
            value: tPts[tk],
            delta,
            movingKey: mk,
            sourceId: target.id,
          });
        }
      }
    }

    for (const mk of yKeys) {
      for (const tk of Y_TARGET_KEYS) {
        const delta = Math.abs(movingPts[mk] - tPts[tk]);
        if (delta <= threshold) {
          candidates.push({
            axis: 'y',
            value: tPts[tk],
            delta,
            movingKey: mk,
            sourceId: target.id,
          });
        }
      }
    }
  }

  let bestX: ResizeCandidate | null = null;
  let bestY: ResizeCandidate | null = null;

  for (const c of candidates) {
    if (c.axis === 'x' && (bestX === null || c.delta < bestX.delta)) {
      bestX = c;
    }
    if (c.axis === 'y' && (bestY === null || c.delta < bestY.delta)) {
      bestY = c;
    }
  }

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

  // Collect guides
  const guides: SnapLine[] = [];

  if (bestX !== null) {
    const seen = new Set<string>();
    for (const c of candidates) {
      if (c.axis === 'x' && c.delta === bestX.delta && c.movingKey === bestX.movingKey) {
        const key = `${c.value}:${c.sourceId}`;
        if (!seen.has(key)) {
          seen.add(key);
          guides.push({ axis: 'x', value: c.value, sourceId: c.sourceId });
        }
      }
    }
  }

  if (bestY !== null) {
    const seen = new Set<string>();
    for (const c of candidates) {
      if (c.axis === 'y' && c.delta === bestY.delta && c.movingKey === bestY.movingKey) {
        const key = `${c.value}:${c.sourceId}`;
        if (!seen.has(key)) {
          seen.add(key);
          guides.push({ axis: 'y', value: c.value, sourceId: c.sourceId });
        }
      }
    }
  }

  return { bounds, guides };
}
