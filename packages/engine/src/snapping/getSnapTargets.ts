import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { SnapTarget } from './types';
import { getNodeWorldBounds } from '../geometry/bounds';
import { isInertContainer } from '../nodes/typeConfig';

/**
 * Snap targets: siblings and parents of each anchor, minus `excludeIds` and
 * inert containers. A move passes one list; a duplicate passes the sources with
 * an empty exclude set. Only the sibling walk consults `excludeIds`.
 */
export function getSnapTargets(
  graph: SceneGraphLike,
  anchorIds: string[],
  excludeIds: readonly string[] = anchorIds,
): SnapTarget[] {
  const excludeSet = new Set(excludeIds);
  const targets: SnapTarget[] = [];
  const seenIds = new Set<string>();
  const seenParentIds = new Set<string | null>();

  for (const anchorId of anchorIds) {
    const node = graph.getNode(anchorId);
    if (!node) continue;
    if (seenParentIds.has(node.parentId)) continue;
    seenParentIds.add(node.parentId);

    const siblingNodes = node.parentId
      ? graph.getChildren(node.parentId)
      : graph.getRootIds().map((id) => graph.getNode(id)!);

    for (const sibling of siblingNodes) {
      if (excludeSet.has(sibling.id) || seenIds.has(sibling.id)) continue;
      if (isInertContainer(sibling)) continue;
      seenIds.add(sibling.id);
      targets.push({
        id: sibling.id,
        bounds: getNodeWorldBounds(graph, sibling.id),
      });
    }

    // A shared parent is processed once, so this is O(selected + siblings)
    // instead of rescanning the same sibling collection for every selected node.
    if (node.parentId && !seenIds.has(node.parentId)) {
      const parent = graph.getNode(node.parentId);
      if (parent && !isInertContainer(parent)) {
        seenIds.add(node.parentId);
        targets.push({
          id: node.parentId,
          bounds: getNodeWorldBounds(graph, node.parentId),
        });
      }
    }
  }

  return targets;
}
