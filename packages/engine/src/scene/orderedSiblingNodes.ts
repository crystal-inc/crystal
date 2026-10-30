import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from './SceneGraphLike';

/** Source order within each parent, with parent groups in first-request order.
 * Reads only sibling lists that contain multiple selected nodes. */
export function orderedSiblingNodes(
  graph: Pick<SceneGraphLike, 'getChildIds'>,
  nodes: readonly BaseNode[],
): readonly BaseNode[] {
  if (nodes.length < 2) return nodes;
  const byParent = new Map<string | null, BaseNode[]>();
  for (const node of nodes) {
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }
  const ordered: BaseNode[] = [];
  for (const [parentId, siblings] of byParent) {
    if (siblings.length === 1) {
      ordered.push(siblings[0]!);
      continue;
    }
    const selected = new Map(siblings.map((node) => [node.id, node]));
    for (const id of graph.getChildIds(parentId)) {
      const node = selected.get(id);
      if (node) ordered.push(node);
    }
  }
  return ordered;
}
