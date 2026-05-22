import { getHoverBehavior, getParentingConfig } from '../nodes/typeConfig';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Walk up from `rawHitId` to find the node that a single click (or hover)
 * should target. Implements step-by-step drill navigation:
 *
 *   - A parent is "open" when it's in `selectedIds` OR it's a top-level
 *     container (`acceptsChildren` with no parent). Open means "its direct
 *     children are reachable".
 *   - The target is the first ancestor (including `rawHitId`) whose parent
 *     is open AND whose own `getHoverBehavior` is `'body'`.
 *   - Label-only nodes (sections at any depth, top-level frames with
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

    const parentIsTopLevelContainer =
      parent.parentId === null && getParentingConfig(parent).acceptsChildren;
    const parentOpen = selectedIds.has(parentId) || parentIsTopLevelContainer;

    if (parentOpen) return current.id;

    currentId = parentId;
  }
  return null;
}
