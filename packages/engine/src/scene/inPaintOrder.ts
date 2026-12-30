import { autoLayoutPaintOrder } from '../layout/stacking';
import type { SceneGraphLike } from './SceneGraphLike';
import { visitSceneHierarchy } from './visitSceneHierarchy';

/**
 * Order one item per node back to front. Visit only sibling lists on the
 * selected paths. A large flat selection takes one pass over its siblings,
 * without looking up an ancestor chain or a sibling rank per comparison.
 */
export function inPaintOrder<T>(
  graph: SceneGraphLike,
  items: readonly T[],
  nodeId: (item: T) => string,
): T[] {
  if (items.length < 2) return items.slice();
  const byId = new Map<string, T>();
  const branches = new Set<string>();
  for (const item of items) {
    const id = nodeId(item);
    byId.set(id, item);
    let parent = graph.getNode(id)?.parentId;
    while (parent != null && !branches.has(parent)) {
      branches.add(parent);
      parent = graph.getNode(parent)?.parentId;
    }
  }

  const ordered: T[] = [];
  visitSceneHierarchy(graph.getChildIds(null), (id) => {
    const item = byId.get(id);
    if (item !== undefined) ordered.push(item);
    if (branches.has(id))
      return autoLayoutPaintOrder(graph.getNode(id), graph.getChildIds(id));
  });
  // An incomplete projection can retain targets outside its visible tree.
  // Ordering must never change membership.
  if (ordered.length !== items.length) {
    for (const item of ordered) byId.delete(nodeId(item));
    for (const item of byId.values()) ordered.push(item);
  }
  return ordered;
}
