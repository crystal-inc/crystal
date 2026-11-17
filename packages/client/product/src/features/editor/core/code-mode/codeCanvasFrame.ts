import type { BaseNode } from '@repo/engine/nodes';
import { isComponentSetVariant, type SceneGraphLike } from '@repo/engine/scene';

/** Bring to code uses concrete nodes. Other selections still reach chat. */
export function isCodeCanvasTarget(
  graph: SceneGraphLike | null,
  node: BaseNode | undefined,
): boolean {
  if (!graph || !node || !node.components.appearance.visible) return false;
  if (
    node.type === 'frame' &&
    node.parentId === null &&
    !node.components.componentVariant
  )
    return true;
  return (
    (!!node.components.componentSet || isComponentSetVariant(graph, node)) &&
    graph
      .getAncestors(node.id)
      .every((parent) => parent.components.appearance.visible)
  );
}

/** Use the component index, so finding controls does not walk the whole page. */
export function getCodeCanvasTargetIds(
  graph: SceneGraphLike | null,
  componentSetIds: ReadonlySet<string>,
): string[] {
  if (!graph) return [];
  const ids = new Set(graph.getRootIds());
  for (const setId of componentSetIds) {
    ids.add(setId);
    for (const childId of graph.getChildIds(setId)) ids.add(childId);
  }
  return [...ids].filter((id) => isCodeCanvasTarget(graph, graph.getNode(id)));
}
