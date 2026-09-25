import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { SnapTarget } from './types';
import { getNodeWorldBounds } from '../geometry/bounds';
import { isInertContainer } from '../nodes/typeConfig';

/**
 * Collects snap targets for given node IDs: siblings + parent frame.
 * Excludes the nodes themselves and inert containers from results.
 */
export function getSnapTargets(
  graph: SceneGraphLike,
  nodeIds: string[],
): SnapTarget[] {
  const excludeSet = new Set(nodeIds);
  const targets: SnapTarget[] = [];
  const seenIds = new Set<string>();
  const seenParentIds = new Set<string | null>();

  for (const nodeId of nodeIds) {
    const node = graph.getNode(nodeId);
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
