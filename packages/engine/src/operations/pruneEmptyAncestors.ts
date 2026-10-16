import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { SceneNodeSnapshot } from '../nodes/types';
import { getParentingConfig } from '../nodes/typeConfig/accessors';

/** Shared bottom-up walk for live cleanup and virtual container preparation.
 * The visitor owns the parent read and removal; false aborts preparation. */
export function visitEmptyAncestors(
  parentIds: Iterable<string | null>,
  nodeAt: (id: string) => SceneNodeSnapshot | undefined,
  hasChildren: (id: string) => boolean,
  visit: (id: string, node: SceneNodeSnapshot) => string | null | false,
): boolean {
  for (const parentId of parentIds) {
    let currentId = parentId;
    while (currentId !== null) {
      const node = nodeAt(currentId);
      if (
        !node ||
        !getParentingConfig(node).removeWhenEmpty ||
        hasChildren(currentId)
      )
        break;
      const next = visit(currentId, node);
      if (next === false) return false;
      currentId = next;
    }
  }
  return true;
}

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
 * OLD parent id (or parent ids) captured BEFORE the mutation. Walks up while
 * the node exists AND is `removeWhenEmpty` AND is now childless, removing each
 * such node with {@link SceneGraphLike.removeNodeOnly} (it is already empty —
 * there are no descendants to cascade-delete). Stops at the first node that is
 * not `removeWhenEmpty`, is not empty, or at the root (`null`).
 *
 * Emptiness uses published membership only when the graph certifies a stable
 * cohort. Otherwise {@link SceneGraphLike.getChildIdsLive} accounts for writes
 * already made inside a coalescing transaction.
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
  parentId: string | null | Iterable<string | null>,
): string[] {
  const parents = (
    typeof parentId === 'string' || parentId === null
      ? [parentId]
      : [...parentId]
  ).filter((id): id is string => id !== null);
  if (parents.length === 0) return [];
  const live = (): string[] => {
    const removed: string[] = [];
    visitEmptyAncestors(
      parents,
      (id) => graph.getNode(id),
      (id) => graph.getChildIdsLive(id).length > 0,
      (id, node) => {
        const next = node.parentId;
        graph.removeNodeOnly(id);
        removed.push(id);
        return next;
      },
    );
    return removed;
  };
  if (parents.length === 1 || !graph.batchUpdateWithPublishedNodes)
    return live();
  return graph.batchUpdateWithPublishedNodes(
    (nodes) => {
      // Call-local plan state, never a retained topology cache. Subsequent reads
      // account for our own removals without rescanning a live transaction.
      const childCounts = new Map<string, number>();
      for (const node of nodes.values()) {
        if (node.parentId !== null)
          childCounts.set(
            node.parentId,
            (childCounts.get(node.parentId) ?? 0) + 1,
          );
      }
      const removed: string[] = [];
      const removedIds = new Set<string>();
      visitEmptyAncestors(
        parents,
        (id) => (removedIds.has(id) ? undefined : nodes.get(id)),
        (id) => (childCounts.get(id) ?? 0) > 0,
        (id, node) => {
          const next = node.parentId;
          graph.removeNodeOnly(id);
          removed.push(id);
          removedIds.add(id);
          if (next !== null)
            childCounts.set(next, (childCounts.get(next) ?? 0) - 1);
          return next;
        },
      );
      return removed;
    },
    live,
    // Only the graph's certified, closed native reader enters this preflight.
    // No empty seed means no cascade: avoid both a census and an empty batch.
    () =>
      parents.some((id) => {
        const node = graph.getNode(id);
        return (
          node !== undefined &&
          getParentingConfig(node).removeWhenEmpty &&
          graph.getChildIdsLive(id).length === 0
        );
      }),
  );
}
