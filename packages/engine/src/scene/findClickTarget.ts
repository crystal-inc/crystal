import { getHoverBehavior, getParentingConfig } from '../nodes/typeConfig';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Walk up from `rawHitId` to find the node that a single click (or hover)
 * should target. Implements step-by-step drill navigation:
 *
 *   - A parent is "open" when it's in `selectedIds` OR it's a top-level
 *     CLICK-INTO container (`acceptsChildren` with no parent, and NOT a
 *     `selectsAsUnit` container). Open means "its direct children are
 *     reachable".
 *   - A `selectsAsUnit` container (a group) is NEVER auto-open, even at the
 *     document root: it is an atomic selection unit, so a hit on its
 *     descendant bubbles up to the group. It opens ONLY once it's already in
 *     `selectedIds` (you ENTER it), so nested groups drill one level per click.
 *   - The target is the first ancestor (including `rawHitId`) whose parent
 *     is open AND whose own `getHoverBehavior` is `'body'`.
 *   - Label-only nodes (sections at any depth, ordinary top-level frames with
 *     children) are skipped during the walk — their body never selects them.
 *
 * Per-type semantics live in `getHoverBehavior` and `getParentingConfig`
 * (engine `typeConfig`); this function only orchestrates the scope walk.
 *
 * Returns null if no in-scope target is found — callers treat that as an
 * empty-space click (clear selection / start marquee).
 */
export function findClickTarget(
  graph: SceneGraphLike,
  rawHitId: string,
  selectedIds: ReadonlySet<string>,
): string | null {
  let currentId: string | null = rawHitId;
  while (currentId !== null) {
    const current = graph.getNode(currentId);
    if (!current) return null;

    if (getHoverBehavior(graph, current) === 'label-only') {
      currentId = current.parentId;
      continue;
    }

    const parentId = current.parentId;
    if (parentId === null) return current.id;

    const parent = graph.getNode(parentId);
    if (!parent) return null;

    // A top-level CLICK-INTO container (frame / section) is auto-open — its
    // children are directly reachable. A `selectsAsUnit` container (a group) is
    // NOT auto-open: it's an atomic selection unit that opens only once it (or
    // an ancestor path) is in `selectedIds`, so a hit bubbles up to the group.
    const parentParenting = getParentingConfig(parent);
    const parentIsTopLevelContainer =
      parent.parentId === null &&
      parentParenting.acceptsChildren &&
      !parentParenting.selectsAsUnit;
    const parentOpen = selectedIds.has(parentId) || parentIsTopLevelContainer;

    if (parentOpen) return current.id;

    currentId = parentId;
  }
  return null;
}
