import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * The page roots the given nodes live under, deduplicated and in page order —
 * selecting a heading names the frame it sits in. Ids absent from the graph
 * name nothing.
 */
export function selectionPageRootIds(
  graph: SceneGraphLike,
  nodeIds: Iterable<string>,
): string[] {
  const roots = new Set<string>();
  for (const nodeId of nodeIds) {
    let cursor = graph.getNode(nodeId);
    while (cursor !== undefined && cursor.parentId !== null)
      cursor = graph.getNode(cursor.parentId);
    if (cursor !== undefined) roots.add(cursor.id);
  }
  return graph.getRootIds().filter((rootId) => roots.has(rootId));
}
