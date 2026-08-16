import type { SceneGraphLike } from "./SceneGraphLike";
import { nodeWorldAffine } from '../geometry/affine';
import { boundsContainPoint } from '../geometry/bounds';
import type { Point, Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import { getHitTestConfig, isInertContainer } from '../nodes/typeConfig';
import { nodeShapeHit } from './shapeHit';

/**
 * Depth-first hit test. Returns the deepest visible node at the given point.
 * Locked nodes ARE hit-testable (preserving existing behavior).
 *
 * A node is hit where it is DRAWN, not where its box is: the point is tested
 * against the node's own contour — through `nodeShapeHit`, which honours
 * rotation, skew, corner radii, a path's fill rule and its holes, and the band
 * a visible stroke paints outside the outline. A node that draws no contour of
 * its own (text, groups, slices, instances) keeps the box rule it always had.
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
 *
 * `getWorldBounds` is the caller's GRAB AFFORDANCE and may be WIDER than the
 * node — the renderer's screen-space pick padding widens it. Where a node draws
 * a contour the shape has already answered for everywhere the shape reaches, so
 * a widened box only still grants a hit OUTSIDE that reach; where a node draws
 * none, the box is the whole rule, exactly as before.
 */
export function hitTest(
  graph: SceneGraphLike,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
  sliceOutlineTolerance = 0,
  fullHitIds?: ReadonlySet<string>,
  candidateIds?: ReadonlySet<string>,
): string | null {
  const rootIds = graph.getRootIds();

  for (let i = rootIds.length - 1; i >= 0; i--) {
    const hit = hitTestNode(graph, rootIds[i]!, worldPoint, getWorldBounds, sliceOutlineTolerance, fullHitIds, candidateIds);
    if (hit) return hit;
  }
  return null;
}

function hitTestNode(
  graph: SceneGraphLike,
  id: string,
  worldPoint: Point,
  getWorldBounds: (id: string) => Bounds,
  sliceOutlineTolerance: number,
  fullHitIds?: ReadonlySet<string>,
  candidateIds?: ReadonlySet<string>,
): string | null {
  const node = graph.getNode(id);
  if (!node || !node.components.appearance.visible) return null;

  if (hasComponent(node, 'children')) {
    const children = graph.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i--) {
      const hit = hitTestNode(graph, children[i]!, worldPoint, getWorldBounds, sliceOutlineTolerance, fullHitIds, candidateIds);
      if (hit) return hit;
    }
  }

  if (isInertContainer(node)) return null;

  // Skip this node's own work for a non-candidate — its bounds read AND its
  // contour solve. A node outside the candidate set can't contain the point, so
  // it can't be the hit. Recursion into children already happened above, so this
  // only short-circuits THIS node.
  if (candidateIds !== undefined && !candidateIds.has(id)) return null;

  if (getHitTestConfig(node).outlineOnly && !fullHitIds?.has(id)) {
    const bounds = getWorldBounds(id);
    const { x, y } = worldPoint;
    const t = sliceOutlineTolerance;
    const inOuter =
      x >= bounds.x - t && x <= bounds.x + bounds.width + t &&
      y >= bounds.y - t && y <= bounds.y + bounds.height + t;
    if (!inOuter) return null;
    const inInterior =
      x > bounds.x + t && x < bounds.x + bounds.width - t &&
      y > bounds.y + t && y < bounds.y + bounds.height - t;
    return inInterior ? null : id;
  }

  const shape = nodeShapeHit(node, nodeWorldAffine(graph, id), worldPoint);
  if (shape !== null && shape.hit) return id;

  // The caller's bounds are a GRAB AFFORDANCE, and it may have widened them —
  // the screen-space pick padding does exactly that. Where a node draws a
  // contour, the shape has already answered for everywhere the shape can reach,
  // so the widened box only still grants a hit OUTSIDE that reach. Without a
  // contour the box is the whole rule, as it always was.
  const bounds = getWorldBounds(id);
  if (!boundsContainPoint(bounds, worldPoint)) return null;
  if (shape !== null && boundsContainPoint(shape.extent, worldPoint)) return null;
  return id;
}
