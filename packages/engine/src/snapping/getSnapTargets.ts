import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { SnapTarget } from './types';
import { getSnapTarget } from './getSnapTarget';
import { isInertContainer } from '../nodes/typeConfig';

/**
 * Snap targets: siblings and parents of each anchor, minus `excludeIds`, inert
 * containers and layers that are not drawn (`getSnapTarget`). A move passes one
 * list; a duplicate passes the sources with an empty exclude set. Only the
 * sibling walk consults `excludeIds`.
 */
export function getSnapTargets(
  graph: SceneGraphLike,
  anchorIds: string[],
  excludeIds: readonly string[] = anchorIds,
): SnapTarget[] {
  const parentIds = new Set<string | null>();
  for (const anchorId of anchorIds) {
    const node = graph.getNode(anchorId);
    if (node) parentIds.add(node.parentId);
  }
  return collectSnapTargets(graph, parentIds, excludeIds);
}

/** Siblings and parent for placement whose node is not in the graph yet. */
export function getSnapTargetsForParent(
  graph: SceneGraphLike,
  parentId: string | null,
  excludeIds: readonly string[] = [],
): SnapTarget[] {
  return collectSnapTargets(graph, [parentId], excludeIds);
}

function collectSnapTargets(
  graph: SceneGraphLike,
  parentIds: Iterable<string | null>,
  excludeIds: readonly string[],
): SnapTarget[] {
  const excludeSet = new Set(excludeIds);
  const targets: SnapTarget[] = [];
  const seenIds = new Set<string>();
  for (const parentId of parentIds) {
    const siblingNodes = parentId
      ? graph.getChildren(parentId)
      : graph.getRootIds().flatMap((id) => {
          const node = graph.getNode(id);
          return node ? [node] : [];
        });
    for (const sibling of siblingNodes) {
      if (excludeSet.has(sibling.id) || seenIds.has(sibling.id)) continue;
      if (isInertContainer(sibling)) continue;
      seenIds.add(sibling.id);
      const target = getSnapTarget(graph, sibling.id);
      if (target) targets.push(target);
    }
    if (parentId && !seenIds.has(parentId)) {
      const parent = graph.getNode(parentId);
      if (parent && !isInertContainer(parent)) {
        seenIds.add(parentId);
        const target = getSnapTarget(graph, parentId);
        if (target) targets.push(target);
      }
    }
  }
  return targets;
}
