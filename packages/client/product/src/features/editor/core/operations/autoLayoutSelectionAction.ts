import { getParentingConfig, hasComponent } from '@repo/engine/nodes';
import { filterToTopLevel, type SceneGraphLike } from '@repo/engine/scene';

/** One shared add/remove intent for the canvas menu and keyboard commands. */
export function autoLayoutSelectionAction(
  graph: SceneGraphLike,
  nodeIds: readonly string[],
): 'add' | 'remove' | null {
  const ids = filterToTopLevel(graph, nodeIds);
  if (ids.length === 0) return null;

  const nodes = ids.map((id) => graph.getNode(id));
  if (
    nodes.some(
      (node) =>
        node == null ||
        hasComponent(node, 'instance') ||
        getParentingConfig(node).rootOnly,
    )
  ) {
    return null;
  }

  const laidOut = nodes.map(
    (node) =>
      node != null &&
      hasComponent(node, 'children') &&
      node.components.children.flexLayout != null,
  );
  if (laidOut.every(Boolean)) return 'remove';
  if (laidOut.every((value) => !value)) return 'add';
  return null;
}
