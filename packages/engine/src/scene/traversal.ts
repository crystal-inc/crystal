import type { SceneGraphLike } from "./SceneGraphLike";
import type { Point, Bounds } from '../geometry/types';
import { hasComponent } from '../nodes/guards';
import { getHitTestConfig, isInertContainer } from '../nodes/typeConfig';

/**
 * Depth-first hit test. Returns the deepest visible node at the given point.
 * Locked nodes ARE hit-testable (preserving existing behavior).
 *
 * `sliceOutlineTolerance` (world space, default 0): width of the outline band
 * along which a slice is considered hit. Slice interiors are click-through.
 *
 * `fullHitIds` (optional): nodes whose outline-only hit semantics are bypassed
 * for this call — the full bounds are hittable. Pass the current selection set
 * so an already-selected slice stays the hit target when the user clicks or
 * starts a drag inside its interior (lets them move it from anywhere).
 *
 * `candidateIds` (optional): when provided, the expensive per-node
 * bounds-containment check (`getWorldBounds(id)` + the contains test) is only
 * performed for nodes in this set. Recursion is NOT pruned — a child can lie
 * outside its parent's AABB, so we still walk every node in z-order — but a
 * non-candidate can never be the hit (its AABB doesn't contain the point by
 * construction of the candidate set), so its bounds work is skipped. Feed the
 * spatial index's hit at the point to make the per-node cost O(candidates)
 * while preserving exact behavior. Omitting it checks every node (legacy).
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

  // Skip the expensive bounds work for non-candidates: a node outside the
  // candidate set can't contain the point, so it can't be the hit. Recursion
  // into children already happened above, so this only short-circuits THIS
  // node's own bounds test.
  if (candidateIds !== undefined && !candidateIds.has(id)) return null;

  const bounds = getWorldBounds(id);
  const { x, y } = worldPoint;

  if (getHitTestConfig(node).outlineOnly && !fullHitIds?.has(id)) {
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

  if (
    x >= bounds.x &&
    x <= bounds.x + bounds.width &&
    y >= bounds.y &&
    y <= bounds.y + bounds.height
  ) {
    return id;
  }

  return null;
}
