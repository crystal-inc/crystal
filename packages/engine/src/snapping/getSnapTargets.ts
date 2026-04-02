import type { SceneGraph } from '../scene/SceneGraph';
import type { SnapTarget } from './types';
import { getNodeWorldBounds } from '../geometry/bounds';

/**
 * Collects snap targets for given node IDs: siblings + parent frame.
 * Excludes the nodes themselves from results.
 */
export function getSnapTargets(graph: SceneGraph, nodeIds: string[]): SnapTarget[] {
  const excludeSet = new Set(nodeIds);
  const targets: SnapTarget[] = [];
  const seenIds = new Set<string>();

  for (const nodeId of nodeIds) {
    const node = graph.getNode(nodeId);
    if (!node) continue;

    // Collect siblings
    const siblingNodes = node.parentId
      ? graph.getChildren(node.parentId)
      : graph.getRootIds().map((id) => graph.getNode(id)!);

    for (const sibling of siblingNodes) {
      if (excludeSet.has(sibling.id) || seenIds.has(sibling.id)) continue;
      seenIds.add(sibling.id);
      targets.push({
        id: sibling.id,
        bounds: getNodeWorldBounds(graph, sibling.id),
      });
    }

    // Collect parent frame
    if (node.parentId && !seenIds.has(node.parentId)) {
      seenIds.add(node.parentId);
      targets.push({
        id: node.parentId,
        bounds: getNodeWorldBounds(graph, node.parentId),
      });
    }
  }

  return targets;
}
