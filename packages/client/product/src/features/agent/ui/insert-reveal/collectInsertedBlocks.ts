import type { SceneGraph } from '@repo/engine/scene';

const MAX_ADDRESSED_NODES = 256;
/** Structural reveal units: unwrap a solitary new container, then keep each subtree atomic.
 * No names, content types, dimensions or agent-specific output conventions are inspected.
 * Existing descendants are never included in a hidden subtree.
 */
export function collectInsertedBlocks(
  graph: SceneGraph,
  wasPresent: (id: string) => boolean,
  ids: readonly string[],
): readonly string[] {
  const added = new Set<string>();
  const protectedContainers = new Set<string>();
  const pending = [...ids];
  while (pending.length) {
    const id = pending.pop()!;
    if (wasPresent(id) || added.has(id) || !graph.getNode(id)) continue;
    if (added.size >= MAX_ADDRESSED_NODES) return []; // A huge atomic insert settles immediately.
    added.add(id);
    for (const child of graph.getChildIds(id)) {
      if (wasPresent(child)) {
        protectedContainers.add(id);
        for (const ancestor of graph.getAncestors(id))
          protectedContainers.add(ancestor.id);
      } else pending.push(child);
    }
  }
  const childIds = (id: string) =>
    graph.getChildIds(id).filter((child) => added.has(child));
  const orderKey = (id: string) =>
    [
      ...graph
        .getAncestors(id)
        .reverse()
        .map((node) => node.id),
      id,
    ].map((nodeId) => {
      const parent = graph.getNode(nodeId)?.parentId ?? null;
      return graph.getChildIds(parent).indexOf(nodeId);
    });
  const roots = [...added].filter(
    (id) => !added.has(graph.getNode(id)?.parentId ?? ''),
  );
  // A single subtree has no relative layer order to resolve. Reading its
  // ancestors' sibling vectors would visit unrelated existing content.
  const ordered =
    roots.length <= 1
      ? roots
      : roots
          .map((id) => ({ id, path: orderKey(id) }))
          .sort((a, b) => {
            for (
              let index = 0;
              index < Math.min(a.path.length, b.path.length);
              index++
            ) {
              const delta = a.path[index]! - b.path[index]!;
              if (delta) return delta;
            }
            return a.path.length - b.path.length;
          })
          .map(({ id }) => id);
  const safeBlocks = (id: string): string[] =>
    protectedContainers.has(id) ? childIds(id).flatMap(safeBlocks) : [id];
  let blocks = ordered.flatMap((id) => safeBlocks(id));
  while (blocks.length === 1) {
    const children = childIds(blocks[0]!);
    if (!children.length) break;
    blocks = children.flatMap(safeBlocks);
  }
  return blocks;
}
