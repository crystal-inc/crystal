import { getHoverBehavior, getParentingConfig } from '../nodes/typeConfig';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Walk up from `rawHitId` to find the node that a single click (or hover)
 * should target. Implements step-by-step drill navigation:
 *
 *   - A parent is "open" when it's in `selectedIds`, holds a selected node
 *     (the user is already inside it), OR it's a top-level CLICK-INTO
 *     container (`acceptsChildren` with no parent, and NOT a `selectsAsUnit`
 *     container). Open means "its direct children are reachable".
 *   - A `selectsAsUnit` container (a group) is NEVER auto-open, even at the
 *     document root: it is an atomic selection unit, so a hit on its
 *     descendant bubbles up to the group. It opens ONLY once it or something
 *     inside it is selected (you ENTER it), so nested groups drill one level
 *     per click.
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
  // The raw hit is usually a selected top-level node or a direct child of
  // an already-open parent. Only a closed ancestor needs the expensive answer
  // to "does any selected node sit inside this container?".
  let entered: ReadonlySet<string> | null = null;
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
    const parentOpen =
      selectedIds.has(parentId) ||
      parentIsTopLevelContainer ||
      (entered ??= enteredContainers(graph, selectedIds)).has(parentId);

    if (parentOpen) return current.id;

    currentId = parentId;
  }
  return null;
}

/**
 * Containers the user is already inside: every ancestor of a selected node.
 * Their children are reachable directly, like the children of a selected one.
 */
function enteredContainers(
  graph: SceneGraphLike,
  selectedIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const entered = new Set<string>();
  for (const id of selectedIds) {
    let parentId = graph.getNode(id)?.parentId ?? null;
    while (parentId !== null && !entered.has(parentId)) {
      entered.add(parentId);
      parentId = graph.getNode(parentId)?.parentId ?? null;
    }
  }
  return entered;
}
