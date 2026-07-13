import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getParentingConfig } from '../nodes/typeConfig/accessors';

/**
 * Remove every ancestor that a just-departed child left childless, cascading
 * upward.
 *
 * A container whose `getParentingConfig(node).removeWhenEmpty === true` (today:
 * `group`) cannot exist without children. When its last child is removed or
 * reparented out, the container itself must go — and if that removal empties
 * ITS parent (a group inside a group), that parent goes too, and so on up the
 * chain. `frame` / `section` are unaffected (they may be empty).
 *
 * Call this AFTER the mutation that may have emptied `parentId`, passing the
 * OLD parent id captured BEFORE the mutation. Walks up from `parentId` while
 * the node exists AND is `removeWhenEmpty` AND is now childless, removing each
 * such node with {@link SceneGraphLike.removeNodeOnly} (it is already empty —
 * there are no descendants to cascade-delete). Stops at the first node that is
 * not `removeWhenEmpty`, is not empty, or at the root (`null`).
 *
 * Emptiness is read through {@link SceneGraphLike.getChildIdsLive} so the
 * decision is correct even when the whole thing runs inside a single coalescing
 * `doc.atomic` (where the cached child index is stale until commit).
 *
 * Atomicity is the caller's responsibility — wrap in `doc.atomic(...)` (or the
 * surrounding op's atomic) so the child removal + this prune land as one undo
 * step.
 *
 * @returns the ids removed, in bottom-up cascade order (empty when nothing was
 *          pruned).
 */
export function pruneEmptyAncestors(
  graph: SceneGraphLike,
  parentId: string | null,
): string[] {
  const removed: string[] = [];
  let currentId = parentId;

  while (currentId !== null) {
    const node = graph.getNode(currentId);
    if (!node) break; // node no longer exists
    if (!getParentingConfig(node).removeWhenEmpty) break; // may exist empty
    if (graph.getChildIdsLive(currentId).length > 0) break; // still has children

    const grandParentId = node.parentId;
    graph.removeNodeOnly(currentId); // already empty — no descendants to sweep
    removed.push(currentId);
    currentId = grandParentId;
  }

  return removed;
}
