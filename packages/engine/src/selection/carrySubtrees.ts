import { getParentingConfig } from '../nodes/typeConfig';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { CarriedMember, Scope } from './types';

/**
 * Take each scope's members and bring their descendants along: the whole of
 * "scale" that a plain resize does not already do.
 *
 * A SCALE IS A RESIZE WITH A LONGER MEMBER LIST. The two gestures were separate
 * implementations for a long time, and the only two things that actually
 * differed were the member set and whether the axes were coupled: both of them
 * parameters, neither of them a geometry. This function is the first of the
 * two; `resizeScope`'s `coupling` is the other.
 *
 * WHY IT IS NOT PART OF `resolveScopes`. A selection splits into scopes at the
 * moment the gesture starts, and the chrome resolves the very same split to
 * decide which boxes to draw: one derivation, so the box the user grabs and
 * the box the gesture measures cannot drift. Whether the drag will CARRY the
 * subtree is decided a moment later, from the modifier held and the container's
 * own kind, and answering it by resolving the selection a second time would
 * make the two answers merely likely to agree. So this takes scopes that already
 * exist and adds to them.
 *
 * THE POLICY IS THE ONE ALREADY IN THE REGISTRY. A member contributes its
 * subtree when its type declares `parenting.scalesDescendants`: the same flag
 * that says a frame's contents grow with it and a section's do not. Nothing here
 * branches on a node type.
 *
 * A SELECTED DESCENDANT IS LEFT ALONE, and so is everything under it: it has a
 * scope of its own (a different parent), and carrying it as well would apply two
 * answers to one node.
 */
export function carrySubtrees(
  scopes: readonly Scope[],
  graph: Pick<SceneGraphLike, 'getNode' | 'getChildIds'>,
): readonly Scope[] {
  const selected = new Set<string>();
  for (const scope of scopes) {
    for (const member of scope.members) selected.add(member.id);
  }

  return scopes.map((scope) => {
    const carried: CarriedMember[] = [];
    for (const member of scope.members) {
      const node = graph.getNode(member.id);
      if (!node) continue;
      const parenting = getParentingConfig(node);
      if (!parenting.acceptsChildren || !parenting.scalesDescendants) continue;
      collectSubtree(graph, member.id, selected, carried);
    }
    return { ...scope, carried };
  });
}

/**
 * Append `containerId`'s descendants to `out`, each one PARENT FIRST so
 * `applyScopeTransform` has a container's own result in hand before it places
 * anything nested in it.
 *
 * The walk does not re-ask `scalesDescendants` on the way down: that flag says
 * whether resizing a container's OWN box grows its contents, and this subtree is
 * not being resized box by box. It is one body being carried, so a section
 * inside a scaled frame travels with everything else in it.
 */
function collectSubtree(
  graph: Pick<SceneGraphLike, 'getNode' | 'getChildIds'>,
  containerId: string,
  selected: ReadonlySet<string>,
  out: CarriedMember[],
): void {
  for (const childId of graph.getChildIds(containerId)) {
    if (selected.has(childId)) continue;
    const child = graph.getNode(childId);
    if (!child) continue;
    // Snapshot: a copy, never a reference into graph-owned state.
    out.push({
      id: childId,
      containerId,
      transform: { ...child.components.transform },
    });
    collectSubtree(graph, childId, selected, out);
  }
}
