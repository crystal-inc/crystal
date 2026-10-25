import type { BaseNode } from '../nodes';
import type { TransformComponent } from '../nodes/types';
import { mapAffinePoint, nodeLocalAffine, wrapSignedDegrees } from './affine';
import { boundsFromPoints } from './transform';
import type { Bounds, Point } from './types';

export interface CanonicalLinearSegment {
  /**
   * The box fields a segment determines, named as what they are: FIVE FIELDS OF
   * THE TRANSFORM COMPONENT, not a parallel type. A segment fixes its box and
   * its angle and says nothing about shear or reflection, so the remaining
   * fields keep whatever the node already carries.
   */
  transform: Pick<
    TransformComponent,
    'x' | 'y' | 'width' | 'height' | 'rotation'
  >;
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
      rotation: wrapSignedDegrees((Math.atan2(dy, dx) * 180) / Math.PI),
    },
    points: [
      [0, height / 2],
      [width, height / 2],
    ],
  };
}

/** Snap a segment's direction to an angular grid while retaining its length. */
export function snapSegmentEndpoint(
  start: Point,
  end: Point,
  stepDegrees: number,
): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const step = (stepDegrees * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const length = Math.hypot(dx, dy);
  return {
    x: start.x + Math.cos(angle) * length,
    y: start.y + Math.sin(angle) * length,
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
