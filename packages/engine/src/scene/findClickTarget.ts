import {
  getHoverBehavior,
  getParentingConfig,
  isInertContainer,
} from '../nodes/typeConfig';
import type { SceneGraphLike } from './SceneGraphLike';

/** Ordinary pointing target and the direct child a completed double-click can enter. */
export interface ClickTarget<Id = string> {
  readonly target: Id;
  readonly childEntry: Id | null;
}

/** Hover and a single click share the same closed-container target. */
export function findClickTarget(
  graph: SceneGraphLike,
  rawHitId: string,
  selectedIds: ReadonlySet<string>,
): string | null {
  return resolveClickTarget(graph, rawHitId, selectedIds)?.target ?? null;
}

/**
 * Selecting a container does not enter it. Only ancestors of a selected child
 * are open to ordinary pointing; its siblings stay reachable in one click.
 * Keep the next direct child alongside the target for double-click entry,
 * without opening the container for hover, single clicks or drag initiation.
 */
export function resolveClickTarget(
  graph: SceneGraphLike,
  rawHitId: string,
  selectedIds: ReadonlySet<string>,
): ClickTarget | null {
  // The raw hit is usually a selected top-level node or a direct child of
  // an already-open parent. Only a closed ancestor needs the expensive answer
  // to "does any selected node sit inside this container?".
  let entered: ReadonlySet<string> | null = null;
  let currentId: string | null = rawHitId;
  let childEntry: string | null = null;
  while (currentId !== null) {
    const current = graph.getNode(currentId);
    if (!current) return null;

    if (
      selectedIds.has(current.id) &&
      getParentingConfig(current).hoverBehavior !== 'label-only'
    )
      return { target: current.id, childEntry };

    // With a selection in another branch, a root frame is a closed target.
    // With no selection its existing click-through workspace behavior remains.
    if (
      childEntry !== null &&
      selectedIds.size > 0 &&
      current.parentId === null &&
      !isInertContainer(current) &&
      getParentingConfig(current).hoverBehavior === 'body-when-empty'
    )
      return { target: current.id, childEntry };

    if (getHoverBehavior(graph, current) === 'label-only') {
      currentId = current.parentId;
      continue;
    }

    const parentId = current.parentId;
    if (parentId === null) return { target: current.id, childEntry };

    const parent = graph.getNode(parentId);
    if (!parent) return null;

    // Initial pointing can enter root frames. Once a selection establishes a
    // scope, another branch stays closed. Sections and inert wrappers stay pass-through.
    const parentParenting = getParentingConfig(parent);
    const parentIsTopLevelContainer =
      parent.parentId === null &&
      parentParenting.acceptsChildren &&
      !parentParenting.selectsAsUnit &&
      (selectedIds.size === 0 ||
        parentParenting.hoverBehavior === 'label-only' ||
        isInertContainer(parent));
    if (
      selectedIds.has(parentId) &&
      parentParenting.hoverBehavior !== 'label-only'
    )
      return { target: parentId, childEntry: current.id };
    const parentOpen =
      selectedIds.has(parentId) ||
      parentIsTopLevelContainer ||
      (entered ??= enteredContainers(graph, selectedIds)).has(parentId);

    if (parentOpen) return { target: current.id, childEntry };

    childEntry = current.id;
    currentId = parentId;
  }
  return null;
}

/**
 * Containers the user is already inside: every ancestor of a selected node.
 * Their children are reachable directly; selected containers themselves stay closed.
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
