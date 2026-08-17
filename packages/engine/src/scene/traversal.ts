import type { SceneGraphLike } from "./SceneGraphLike";
import { nodeWorldAffine } from '../geometry/affine';
import { distanceToBounds } from '../geometry/bounds';
import type { Point, Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import { getHitTestConfig, isInertContainer } from '../nodes/typeConfig';
import { nodeShapeDistance } from './shapeHit';

/**
 * Depth-first hit test. Returns the deepest visible node at the given point.
 * Locked nodes ARE hit-testable (preserving existing behavior).
 *
 * A node is hit where it is DRAWN, not where its box is: the point is measured
 * against the node's own contour — through `nodeShapeDistance`, which honours
 * rotation, skew, corner radii, a path's fill rule and its holes, and the band
 * a visible stroke paints outside the outline. A node that draws no contour of
 * its own (text, groups, instances) is measured against the box the caller
 * reports for it; a slice keeps its outline-only rule.
 *
 * `grabTolerance` (world space, default 0) is how far OUTSIDE that region the
 * pointer may still be and count as on it — the small forgiveness a canvas owes
 * anyone aiming at a hairline or the tip of a star. It is a DISTANCE, uniform
 * around every shape, so it follows a rotated element round its own edges and
 * rounds off at a corner instead of granting half again as much diagonally. It
 * does not reach a slice, whose band is its own (see `sliceOutlineTolerance`).
 *
 * `sliceOutlineTolerance` (world space, default 0): width of the outline band
 * along which a slice is considered hit. Slice interiors are click-through.
 *
 * `fullHitIds` (optional): nodes whose outline-only hit semantics are bypassed
 * for this call — the full bounds are hittable. Pass the current selection set
 * so an already-selected slice stays the hit target when the user clicks or
 * starts a drag inside its interior (lets them move it from anywhere).
 *
 * `candidateIds` (optional): when provided, ALL of a node's own per-node work —
 * the `getWorldBounds(id)` read AND the contour solve — is performed only for
 * nodes in this set. Recursion is NOT pruned — a child can lie outside its
 * parent's AABB, so we still walk every node in z-order — but a non-candidate
 * can never be the hit (its AABB doesn't contain the point by construction of
 * the candidate set), so none of that work runs for it. Feed the spatial index's
 * hit at the point to make the per-node cost O(candidates) while preserving
 * exact behavior. Omitting it checks every node (legacy).
 */
export function hitTest(
  graph: SceneGraphLike,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
  sliceOutlineTolerance = 0,
  fullHitIds?: ReadonlySet<string>,
  candidateIds?: ReadonlySet<string>,
  grabTolerance = 0,
): string | null {
  const rootIds = graph.getRootIds();

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = hitTestNode(graph, rootIds[i]!, worldPoint, getWorldBounds, sliceOutlineTolerance, fullHitIds, candidateIds, grabTolerance);
    if (hit) return hit;
  }
  return null;
}

/**
 * The smallest `grabTolerance` at which `hitTest` would take this point for
 * this node — `0` when the pointer is already on it, `Infinity` when no
 * tolerance ever will.
 *
 * This is the ONE statement of what a node offers a pointer, and `hitTest` is
 * it compared against the tolerance in force. A caller that must ORDER several
 * nodes by how near they are — so the closest grabbable one wins rather than
 * the topmost — asks the same question here and gets an answer it can sort,
 * with no second description of a node's reach to drift from the first.
 *
 * A SLICE answers `0` or `Infinity` and nothing between: its band is its own
 * `sliceOutlineTolerance` and no amount of grab tolerance widens it, so there
 * is no reach at which it becomes grabbable if it is not already.
 *
 * `maxDistance` is how far to look. Every answer is either within it or
 * `Infinity` — a caller never has to check the number it gets back against the
 * reach it asked about.
 *
 * Visibility, inert containers and z-order are the traversal's business, not
 * this function's: it answers for the node's geometry alone.
 */
export function nodeHitDistance(
  graph: SceneGraphLike,
  id: string,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
  sliceOutlineTolerance = 0,
  fullHitIds?: ReadonlySet<string>,
  maxDistance = Infinity,
): number {
  const node = graph.getNode(id);
  if (!node) return Infinity;

  if (getHitTestConfig(node).outlineOnly && !fullHitIds?.has(id)) {
    return onSliceOutline(getWorldBounds(id), worldPoint, sliceOutlineTolerance)
      ? 0
      : Infinity;
  }

  const shape = nodeShapeDistance(node, nodeWorldAffine(graph, id), worldPoint, maxDistance);
  if (shape !== null) return shape;
  const box = distanceToBounds(getWorldBounds(id), worldPoint);
  return box > maxDistance ? Infinity : box;
}

/**
 * A slice is grabbed on its dashed outline and nowhere else: within `tolerance`
 * of the border on either side of it, and click-through everywhere inside.
 */
function onSliceOutline(bounds: Bounds, point: Point, tolerance: number): boolean {
  const { x, y } = point;
  const t = tolerance;
  const inOuter =
    x >= bounds.x - t && x <= bounds.x + bounds.width + t &&
    y >= bounds.y - t && y <= bounds.y + bounds.height + t;
  if (!inOuter) return false;
  const inInterior =
    x > bounds.x + t && x < bounds.x + bounds.width - t &&
    y > bounds.y + t && y < bounds.y + bounds.height - t;
  return !inInterior;
}

function hitTestNode(
  graph: SceneGraphLike,
  id: string,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
  sliceOutlineTolerance: number,
  fullHitIds: ReadonlySet<string> | undefined,
  candidateIds: ReadonlySet<string> | undefined,
  grabTolerance: number,
): string | null {
  const node = graph.getNode(id);
  if (!node || !node.components.appearance.visible) return null;

  if (hasComponent(node, 'children')) {
    const children = graph.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i--) {
      const hit = hitTestNode(graph, children[i]!, worldPoint, getWorldBounds, sliceOutlineTolerance, fullHitIds, candidateIds, grabTolerance);
      if (hit) return hit;
    }
  }

  if (isInertContainer(node)) return null;

  // Skip this node's own work for a non-candidate — its bounds read AND its
  // contour solve. A node outside the candidate set can't contain the point, so
  // it can't be the hit. Recursion into children already happened above, so this
  // only short-circuits THIS node.
  if (candidateIds !== undefined && !candidateIds.has(id)) return null;

  const distance = nodeHitDistance(
    graph,
    id,
    worldPoint,
    getWorldBounds,
    sliceOutlineTolerance,
    fullHitIds,
    grabTolerance,
  );
  return distance <= grabTolerance ? id : null;
}
