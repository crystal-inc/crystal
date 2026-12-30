import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';
import { visitSceneHierarchy } from './visitSceneHierarchy';

/**
 * Source order, back to front as the nodes lie in the tree, whichever parents
 * they have. Reads only the sibling lists where the paths to them part.
 */
export function orderedSiblingNodes(
  graph: Pick<SceneGraphLike, 'getChildIds' | 'getNode'>,
  nodes: readonly BaseNode[],
): readonly BaseNode[] {
  if (nodes.length < 2) return nodes;
  const byParent = new Map<string | null, Map<string, BaseNode>>();
  for (const node of nodes) {
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.set(node.id, node);
    else byParent.set(node.parentId, new Map([[node.id, node]]));
  }
  const ordered =
    byParent.size === 1
      ? inSiblingOrder(graph, nodes[0]!.parentId, byParent)
      : inTreeOrder(graph, byParent);
  if (ordered.length === nodes.length) return ordered;
  // Ordering never changes which nodes there are.
  const unlisted = new Map(nodes.map((node) => [node.id, node]));
  for (const { id } of ordered) unlisted.delete(id);
  return [...ordered, ...unlisted.values()];
}

function inSiblingOrder(
  graph: Pick<SceneGraphLike, 'getChildIds'>,
  parentId: string | null,
  byParent: ReadonlyMap<string | null, ReadonlyMap<string, BaseNode>>,
): BaseNode[] {
  const siblings = byParent.get(parentId);
  if (!siblings || siblings.size < 2) return [...(siblings?.values() ?? [])];
  const ordered: BaseNode[] = [];
  for (const id of graph.getChildIds(parentId)) {
    const node = siblings.get(id);
    if (!node) continue;
    ordered.push(node);
    if (ordered.length === siblings.size) break;
  }
  return ordered;
}

function inTreeOrder(
  graph: Pick<SceneGraphLike, 'getChildIds' | 'getNode'>,
  byParent: Map<string | null, Map<string, BaseNode>>,
): BaseNode[] {
  // Add the ancestors that lead to the nodes.
  const passed = new Set<string>();
  for (const start of [...byParent.keys()]) {
    let parent = start === null ? undefined : graph.getNode(start);
    while (parent) {
      const siblings = byParent.get(parent.parentId);
      if (siblings?.has(parent.id)) break;
      passed.add(parent.id);
      if (siblings) {
        siblings.set(parent.id, parent);
        break;
      }
      byParent.set(parent.parentId, new Map([[parent.id, parent]]));
      parent =
        parent.parentId === null ? undefined : graph.getNode(parent.parentId);
    }
  }
  const ordered: BaseNode[] = [];
  visitSceneHierarchy(inSiblingOrder(graph, null, byParent), (node) => {
    if (!passed.has(node.id)) ordered.push(node);
    if (byParent.has(node.id)) return inSiblingOrder(graph, node.id, byParent);
  });
  return ordered;
}
