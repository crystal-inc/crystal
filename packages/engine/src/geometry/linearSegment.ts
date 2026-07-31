import type { BaseNode } from '../nodes';
import { mapAffinePoint, nodeLocalAffine } from './affine';
import { boundsFromPoints } from './transform';
import type { Bounds, Point, TransformSnapshot } from './types';

export interface CanonicalLinearSegment {
  transform: TransformSnapshot;
  points: [[number, number], [number, number]];
}

/**
 * Represent the directed segment `start → end` as a horizontal local line
 * rotated around its center. The local points retain endpoint order, so an
 * end arrowhead continues to target `end` even for reverse-direction drags.
 */
export function canonicalLinearSegment(
  start: Point,
  end: Point,
  height = 1,
): CanonicalLinearSegment {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const width = Math.hypot(dx, dy);
  const center = {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2,
  };
  return {
    transform: {
      x: center.x - width / 2,
      y: center.y - height / 2,
      width,
      height,
      rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
    },
    points: [
      [0, height / 2],
      [width, height / 2],
    ],
  };
}

/**
 * Bounds of arbitrary node-local tuple points in the node's parent coordinate
 * space. Uses the same center-rotation/flip affine as rendering.
 */
export function getNodePointBoundsInParent(
  node: BaseNode,
  points: readonly (readonly [number, number])[],
): Bounds {
  const affine = nodeLocalAffine(node);
  return boundsFromPoints(
    points.map(([x, y]) => mapAffinePoint(affine, { x, y })),
  );
}
