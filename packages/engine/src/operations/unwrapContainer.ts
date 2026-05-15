import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { canAcceptChild } from '../nodes/typeConfig/accessors';
import { moveNodePreservingWorldPosition } from './moveNode';

/**
 * Promotes a container's children up to its parent (preserving absolute
 * world positions) then removes the container.
 *
 * Returns `true` if the unwrap succeeded, `false` if it was aborted because
 * one or more children cannot be legally placed at the grandparent level
 * (e.g., a section nested in a frame cannot be promoted to that frame's
 * parent if the parent rejects sections). Aborting is safer than a partial
 * unwrap that would leave children orphaned or misplaced.
 */
export function unwrapContainer(graph: SceneGraphLike, containerId: string): boolean {
  const container = graph.getNode(containerId);
  if (!container) return false;

  const parentId = container.parentId;
  const parent = parentId != null ? graph.getNode(parentId) : null;
  const childIds = [...graph.getChildIds(containerId)];

  // Validate: all children must be accepted by the grandparent.
  // When parentId is null (root), there is no parent node to restrict children,
  // so any node type is valid at root level.
  if (parent != null) {
    for (const childId of childIds) {
      const child = graph.getNode(childId);
      if (!child) continue;
      if (!canAcceptChild(parent, child)) return false;
    }
  }

  // Intentionally NOT wrapped in a single batchUpdate. Each move is its own
  // transaction so the byParent shadow index is rebuilt between calls.
  // Batching all moves + removeNode into one transaction causes removeNode to
  // see stale index state (children still under the container), deleting the
  // already-moved children along with the container. Sequential transactions
  // are safe here because the container is still present until all moves
  // complete, and each move's world-position computation only depends on the
  // container's own transform (which is stable throughout).
  //
  // IMPORTANT FUTURE-MAINTAINER NOTE: this relies on `moveNodePreservingWorldPosition`
  // issuing separate transactions for `moveNode` and `updateComponent`. If that
  // function is ever refactored to use a single batchUpdate internally (or any
  // batching is added at the lower level), this unwrap logic MUST be revisited —
  // the byParent shadow staleness will resurface.
  for (const childId of childIds) {
    moveNodePreservingWorldPosition(graph, childId, parentId);
  }
  graph.removeNode(containerId);
  return true;
}
