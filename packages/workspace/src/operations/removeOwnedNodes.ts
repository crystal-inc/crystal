/**
 * Remove the nodes something owns without taking anyone else's with them:
 * whatever sits below them and is not theirs first moves out to where its
 * outermost owned ancestor sits, at that place and in the same place on the
 * canvas. For stand-ins removed outside history, where nothing could bring
 * back what a recursive removal took along.
 */
import { canAcceptChildInGraph } from '@repo/engine/nodes';
import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';

/** Move every child of `ids` that `owned` does not hold out of them. */
export function liftForeignChildren(
  graph: SceneGraph,
  owned: ReadonlySet<string>,
  ids: Iterable<string>,
): void {
  for (const id of ids) {
    if (!graph.getNode(id)) continue;
    for (const childId of [...graph.getChildIds(id)]) {
      if (owned.has(childId)) continue;
      let top = id;
      for (
        let up = graph.getNode(top)!.parentId;
        up !== null && owned.has(up) && graph.getNode(up);
        up = graph.getNode(up)!.parentId
      )
        top = up;
      const parentId = graph.getNode(top)!.parentId;
      const parent = parentId === null ? undefined : graph.getNode(parentId);
      const child = graph.getNode(childId)!;
      if (parent && !canAcceptChildInGraph(graph, parent, child)) {
        moveNodePreservingWorldPosition(graph, childId, null);
        continue;
      }
      const target = parent ? parentId : null;
      const index = graph.getChildIds(target).indexOf(top);
      moveNodePreservingWorldPosition(
        graph,
        childId,
        target,
        index < 0 ? undefined : index,
      );
    }
  }
}

/** Remove `owned` (those still present), keeping everything else. */
export function removeOwnedNodes(
  graph: SceneGraph,
  owned: ReadonlySet<string>,
): void {
  liftForeignChildren(graph, owned, owned);
  for (const id of owned) if (graph.getNode(id)) graph.removeNode(id);
}
