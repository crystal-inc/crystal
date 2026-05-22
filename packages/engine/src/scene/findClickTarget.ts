import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Walk up from `rawHitId` to find the node that a single click (or hover)
 * should target. Implements step-by-step drill navigation:
 *
 *   - A parent is "open" when it's in `selectedIds` OR it's a top-level
 *     frame/section. Open means "its direct children are reachable".
 *   - The target is the first ancestor (including `rawHitId`) whose parent
 *     is open.
 *   - Top-level frame body with children → null (label-only). Empty top-level
 *     frame body → selectable directly.
 *   - Section body → null at any depth (sections are always label-only).
 *   - Top-level non-container leaves (rect / text / image / line / arrow /
 *     path / slice) are body-selectable.
 *
 * Effect: a click on a deeply-nested element first selects the outermost
 * container under the user's current scope. Subsequent clicks (after the
 * scope advances via the previous selection) drill one level deeper.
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

    // Section is always label-only — its body never selects it.
    if (current.type === 'section') {
      currentId = current.parentId;
      continue;
    }

    const parentId = current.parentId;
    if (parentId === null) {
      // Root-level node. Top-level frame with children is label-only;
      // empty top-level frame is selectable (leaf-like).
      if (current.type === 'frame' && graph.getChildIds(current.id).length > 0) {
        return null;
      }
      return current.id;
    }

    const parent = graph.getNode(parentId);
    if (!parent) return null;

    const parentIsTopLevelContainer =
      parent.parentId === null && (parent.type === 'frame' || parent.type === 'section');
    const parentOpen = selectedIds.has(parentId) || parentIsTopLevelContainer;

    if (parentOpen) {
      return current.id;
    }

    currentId = parentId;
  }
  return null;
}
