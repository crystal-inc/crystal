import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { autoLayoutPaintOrder } from '../layout/stacking';

/** Compare selected roots in canvas order, even when they have different parents. */
export function orderHtmlRoots(
  graph: SceneGraphLike,
  roots: BaseNode[],
  charge: (units: number) => void,
): void {
  const ranks = new Map<string | null, Map<string, number>>();
  const paths = new Map<string, number[]>();
  for (const root of roots) {
    const path: number[] = [];
    let node: BaseNode | undefined = root;
    while (node) {
      charge(1);
      if (!ranks.has(node.parentId)) {
        const ids = graph.getChildIds(node.parentId);
        charge(ids.length);
        const parent = node.parentId ? graph.getNode(node.parentId) : undefined;
        ranks.set(
          node.parentId,
          new Map(
            autoLayoutPaintOrder(parent, ids).map((id, index) => [id, index]),
          ),
        );
      }
      const rank = ranks.get(node.parentId)!.get(node.id);
      if (rank === undefined)
        throw new Error('HTML export scene has inconsistent parent links');
      path.push(rank);
      node = node.parentId ? graph.getNode(node.parentId) : undefined;
    }
    paths.set(root.id, path.reverse());
  }
  roots.sort((left, right) => {
    const a = paths.get(left.id)!,
      b = paths.get(right.id)!;
    for (let i = 0; i < Math.min(a.length, b.length); i++)
      if (a[i] !== b[i]) return a[i]! - b[i]!;
    return a.length - b.length;
  });
}
