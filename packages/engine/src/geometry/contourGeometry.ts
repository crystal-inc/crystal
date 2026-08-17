/**
 * A contour, carried out of a node's own space into the world.
 *
 * The engine describes a shape as `SubPath[]` in the node's LOCAL space —
 * `[0, width] × [0, height]` — with each vertex's bezier handles stored as
 * OFFSETS from their anchor. Anything that has to draw that shape somewhere
 * else needs the same curve expressed as absolute points in the space it draws
 * in, and it needs it through the node's COMPLETE affine: a projected origin
 * plus a rotation would drop ancestor shear, composed axis scale and mirroring,
 * and place the outline off the shape it is outlining.
 *
 * An affine maps a cubic to a cubic — control points map linearly and the curve
 * follows — so mapping the anchors and the handle ENDPOINTS is exact. Nothing
 * is flattened here, and deliberately: the consumer that draws this knows the
 * zoom it is drawing at, and a polyline resolved for one zoom is visibly
 * faceted at the next one up.
 *
 * `startsSubPath` is how a compound shape survives the trip. A rectangle with a
 * hole is two rings, and a flat vertex list that lost the boundary between them
 * would draw a line joining the two.
 */
import type { SubPath } from '../nodes/types';
import { mapAffinePoint, type Affine2D } from './affine';

/** A world-space point. */
export interface WorldPoint {
  x: number;
  y: number;
}

/** One contour vertex in world space: anchor + absolute handle endpoints. */
export interface WorldContourVertex {
  anchor: WorldPoint;
  /** Absolute world endpoint of the in-handle, or null when absent. */
  handleIn: WorldPoint | null;
  /** Absolute world endpoint of the out-handle, or null when absent. */
  handleOut: WorldPoint | null;
  /** True on the FIRST vertex of each subpath — where a new ring begins. */
  startsSubPath: boolean;
}

/**
 * Map every subpath's anchors and absolute handle endpoints through one
 * complete local→world affine, keeping the ring boundaries.
 */
export function contourVerticesFromAffine(
  subPaths: readonly SubPath[],
  localToWorld: Affine2D,
): WorldContourVertex[] {
  const toWorld = (x: number, y: number): WorldPoint =>
    mapAffinePoint(localToWorld, { x, y });

  const out: WorldContourVertex[] = [];
  for (const subPath of subPaths) {
    let first = true;
    for (const v of subPath.vertices) {
      out.push({
        anchor: toWorld(v.x, v.y),
        handleIn: v.handleIn
          ? toWorld(v.x + v.handleIn.x, v.y + v.handleIn.y)
          : null,
        handleOut: v.handleOut
          ? toWorld(v.x + v.handleOut.x, v.y + v.handleOut.y)
          : null,
        startsSubPath: first,
      });
      first = false;
    }
  }
  return out;
}
