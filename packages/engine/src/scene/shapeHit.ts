/**
 * Point-against-shape for a NODE, one layer up from the pure contour maths in
 * `paths/hitGeometry.ts`.
 *
 * It lives under `scene/` rather than beside its geometry siblings in
 * `geometry/bounds.ts` because it reads the node's contour through
 * `nodeToSubPaths`, and `paths/` already depends on `geometry/`. Putting it
 * there would turn a one-way dependency into a cycle for the sake of adjacency.
 */

import { type Affine2D, invertAffine, mapAffinePoint } from '../geometry/affine';
import {
  boundsContainPoint,
  getNodeStrokeOutset,
  getNodeStrokeOutsetPerSide,
} from '../geometry/bounds';
import type { Bounds, Point } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import type { BaseNode } from '../nodes/types';
import { computeSubPathsBounds, nodeToSubPaths } from '../paths/geometry';
import { subPathsContainPoint } from '../paths/hitGeometry';

/** What a node's own drawn shape says about a world point. */
export interface NodeShapeHit {
  /**
   * The point is ON the shape: inside its contour under the node's fill rule,
   * or within the band its strokes paint outside that contour.
   */
  readonly hit: boolean;
  /**
   * World-space bounds of that same region — everywhere the shape could
   * possibly claim. A caller widening a node's grab affordance can tell the
   * part of its widened box that lies OUTSIDE the shape from the part where the
   * shape itself is the answer.
   */
  readonly extent: Bounds;
}

/**
 * Test a world point against the shape a node DRAWS, rather than the box the
 * node occupies.
 *
 * `null` means the node draws no contour of its own and the caller must keep
 * whatever box rule it already had. Three kinds of node answer that way:
 *
 * - one whose geometry primitive is `'none'` — TEXT is a block that selects
 *   from anywhere in its box including the gaps between its letters, a GROUP is
 *   reached through its children, and a SLICE keeps its outline-only rule;
 * - an INSTANCE, which paints its resolved subtree and not its own frame, so
 *   its own contour would answer for a shape it does not draw. The layers
 *   inside it are tested here individually, through this same function;
 * - a node whose contour came back empty or unmeasurable.
 *
 * The point is carried into the node's own space through `worldAffine`, so a
 * rotated, skewed or mirrored node is tested exactly rather than against an
 * approximation of where it sits. `worldAffine` maps the node's LOCAL box —
 * `[0, width] × [0, height]` — into world space; `nodeWorldAffine(graph, id)`
 * builds it for a node in a graph, and a resolved instance layer carries its
 * own.
 *
 * The stroke reach is applied in the node's local space rather than in world
 * space. Node transforms carry rotation, skew and mirroring but no scale, so
 * the two agree except under NESTED skews, where an axis genuinely stretches —
 * the same simplification `getNodeVisualBounds` already makes.
 *
 * A PER-SIDE stroke keeps its asymmetric reach. The band around a contour is
 * measured as one distance, because a contour has no named sides — a star's
 * arm is not a "top" — so the distance is the widest side's. That alone would
 * make a 20-unit top-only border grabbable 20 units BELOW the shape as well, so
 * the band is confined to the contour widened PER SIDE, in the node's own local
 * space where "top" still means something. A uniform stroke is unaffected: its
 * per-side box already contains everything within its own reach.
 */
export function nodeShapeHit(
  node: BaseNode,
  worldAffine: Affine2D,
  worldPoint: Point,
): NodeShapeHit | null {
  if (hasComponent(node, 'instance')) return null;

  const subPaths = nodeToSubPaths(node);
  if (subPaths.length === 0) return null;

  const local = computeSubPathsBounds(subPaths);
  if (
    !Number.isFinite(local.minX) ||
    !Number.isFinite(local.minY) ||
    !Number.isFinite(local.maxX) ||
    !Number.isFinite(local.maxY)
  ) {
    return null;
  }

  const perSide = getNodeStrokeOutsetPerSide(node);
  const reach = {
    minX: local.minX - perSide.left,
    minY: local.minY - perSide.top,
    maxX: local.maxX + perSide.right,
    maxY: local.maxY + perSide.bottom,
  };
  const extent = worldExtent(reach, worldAffine);
  // Outside everything the shape could claim, so there is nothing to solve.
  if (!boundsContainPoint(extent, worldPoint)) return { hit: false, extent };

  let localPoint: Point;
  try {
    localPoint = mapAffinePoint(invertAffine(worldAffine), worldPoint);
  } catch {
    // A singular placement draws nothing anyone can point at.
    return { hit: false, extent };
  }

  const fillRule = hasComponent(node, 'path')
    ? node.components.path.fillRule
    : 'nonzero';
  // Beyond the per-side reach the strokes simply are not drawn, so only the
  // interior is left to answer.
  const outset = withinLocalBox(localPoint, reach)
    ? getNodeStrokeOutset(node)
    : 0;

  return {
    hit: subPathsContainPoint(subPaths, localPoint, fillRule, outset),
    extent,
  };
}

/** A local box, as `computeSubPathsBounds` reports one, widened or not. */
interface LocalBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function withinLocalBox(point: Point, box: LocalBox): boolean {
  return (
    point.x >= box.minX &&
    point.x <= box.maxX &&
    point.y >= box.minY &&
    point.y <= box.maxY
  );
}

/**
 * Where a local box lands in world space, axis-aligned.
 *
 * Callers pass the contour's control hull widened by the stroke. The hull is a
 * guaranteed upper bound on where the curves go, so mapping its four corners
 * and taking their span can only ever be generous — never tight enough to cut
 * off part of the shape.
 */
function worldExtent(local: LocalBox, worldAffine: Affine2D): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const x of [local.minX, local.maxX]) {
    for (const y of [local.minY, local.maxY]) {
      const world = mapAffinePoint(worldAffine, { x, y });
      minX = Math.min(minX, world.x);
      minY = Math.min(minY, world.y);
      maxX = Math.max(maxX, world.x);
      maxY = Math.max(maxY, world.y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
