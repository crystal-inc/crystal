import { isCurrentFlexFlowChild } from '@repo/engine/layout';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { projectWireAutoLayout } from '../../../render-core/delta/projectWireAutoLayout';
import { projectedSceneGraph } from '../../../rendering/helpers/projectedSceneGraph';

function resizesInFlow(node: BaseNode): boolean {
  const sizing = node.components.children?.flexLayout?.sizing;
  return isCurrentFlexFlowChild(node) &&
    (sizing?.horizontal === 'hug' || sizing?.vertical === 'hug');
}

/** Use the canvas's flex projection for the branch affected by a departure.
 * A fixed or absolute intermediate frame cannot pass a size change upstream. */
export function projectAutoLayoutDeparture(
  graph: SceneGraphLike,
  targetId: string,
  sourceParents: ReadonlySet<string>,
): SceneGraphLike | null {
  const containers = new Map<string, BaseNode>();
  for (const sourceId of sourceParents) {
    const path: BaseNode[] = [];
    for (let node: BaseNode | null | undefined = graph.getNode(sourceId); node; node = graph.getParent(node.id)) {
      if (!node.components.children?.flexLayout) break;
      path.push(node);
      if (node.id === targetId) {
        for (const container of path) containers.set(container.id, container);
        break;
      }
      if (!resizesInFlow(node)) break;
    }
  }
  const target = containers.get(targetId);
  if (!target) return null;

  // Higher flex parents can reposition the target or reallocate a Fill axis.
  let child = target;
  for (let parent = graph.getParent(child.id); parent; parent = graph.getParent(child.id)) {
    if (!resizesInFlow(child) || !parent.components.children?.flexLayout) break;
    containers.set(parent.id, parent);
    child = parent;
  }

  const input = [...containers.values()]
    .map((node) => ({ node, depth: graph.getAncestors(node.id).length }))
    .sort((a, b) => a.depth - b.depth)
    .map(({ node }) => node);
  try {
    const projection = projectWireAutoLayout(input, graph, undefined);
    return projection.converged
      ? projectedSceneGraph(graph, (id) => projection.nodes.get(id) ?? graph.getNode(id))
      : null;
  } catch {
    // The existing insertion path retains its authored fallback on invalid geometry.
    return null;
  }
}
