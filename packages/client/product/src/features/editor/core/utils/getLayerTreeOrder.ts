import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * DFS over the layer tree filtered to `ids`. Stable order regardless of how
 * the selection was built — multi-selection ops that need a deterministic
 * sequence (rename pattern, paste destination order, …) read order from
 * here so the result doesn't depend on click order or store insertion.
 */
export function getLayerTreeOrder(
  graph: SceneGraphLike,
  ids: readonly string[],
): readonly string[] {
  if (ids.length === 0) return [];
  const set = new Set(ids);
  const result: string[] = [];

  const visit = (parentId: string | null): void => {
    for (const childId of graph.getChildIds(parentId)) {
      if (set.has(childId)) result.push(childId);
      visit(childId);
    }
  };
  visit(null);

  return result;
}
