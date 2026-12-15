import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { canAcceptChildInGraph } from '../nodes/typeConfig/accessors';
import { moveNodePreservingWorldPosition } from './moveNode';

/**
 * Promotes a container's children up to its parent, then removes the
 * container. Nothing visibly changes: each child keeps its world placement
 * (position and orientation, so a rotated container's children stay turned),
 * and the children take the CONTAINER'S SLOT among its siblings, in their own
 * order, so stacking and an auto-layout parent's flow order are kept.
 *
 * Returns the array of promoted child ids on success, or `null` if the
 * unwrap was aborted because one or more children cannot be legally placed
 * at the grandparent level (e.g., a section nested in a frame cannot be
 * promoted to that frame's parent if the parent rejects sections). Aborting
 * is safer than a partial unwrap that would leave children orphaned or
 * misplaced.
 *
 * @remarks
 * Atomicity is the caller's responsibility. When called outside any wrapping
 * `doc.atomic`/`batchUpdate`, each child reparent is its own Yjs
 * transaction, producing multiple undo entries. Callers that want a single
 * undo step (e.g., the canvas context menu) must wrap this call in
 * `doc.atomic(...)` themselves.
 */
export function unwrapContainer(
  graph: SceneGraphLike,
  containerId: string,
): string[] | null {
  const container = graph.getNode(containerId);
  if (!container) return null;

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
      if (!canAcceptChildInGraph(graph, parent, child)) return null;
    }
  }

  // Move all children to the grandparent first, then remove only the
  // container node itself.
  //
  // We use `removeNodeOnly` (not `removeNode`) to avoid the Yjs transaction-
  // coalescing trap: when this function is called inside an outer transaction
  // (e.g. `doc.atomic`), ALL inner `transact` calls, including the ones
  // issued by `moveNodePreservingWorldPosition`, are folded into that outer
  // transaction. The Yjs observer fires only when the outer transaction
  // commits, so the `byParent` shadow index is NOT rebuilt between moves.
  // If `removeNode` were used here, its `collectDescendants` call would read
  // the stale `byParent` and find the already-reparented children still listed
  // under the container, deleting them along with the container (data loss).
  //
  // `removeNodeOnly` skips descendant collection entirely. It is correct
  // here because we've already moved every child away in the loop above, so
  // no descendants remain to be cleaned up.
  // Each child is inserted just before the container, which therefore
  // stays after them until it is removed.
  const slot = graph.getChildIds(parentId).indexOf(containerId);
  childIds.forEach((childId, offset) => {
    moveNodePreservingWorldPosition(
      graph,
      childId,
      parentId,
      slot < 0 ? undefined : slot + offset,
    );
  });
  graph.removeNodeOnly(containerId);
  return childIds;
}
