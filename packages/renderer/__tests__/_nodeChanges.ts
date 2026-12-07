import type { NodeComponents } from '@repo/engine/nodes';
import type { RecentNodeChange, SceneGraphLike } from '@repo/engine/scene';

export function drainNodeChanges(
  graph: Pick<SceneGraphLike, 'getRecentNodeChanges'>,
) {
  const changes = graph.getRecentNodeChanges();
  const nodes = new Set(changes.keys());
  const nodeTouches = new Map<string, Set<keyof NodeComponents>>();
  const transformPositionOnly = new Map<string, boolean>();
  const siblingOrderOnlyNodes = new Set<string>();
  for (const [id, row] of changes) {
    if (row.siblingOrderOnly) siblingOrderOnlyNodes.add(id);
    if (row.touched !== undefined) nodeTouches.set(id, new Set(row.touched));
    if (row.positionOnly !== undefined)
      transformPositionOnly.set(id, row.positionOnly);
  }
  return { nodes, nodeTouches, transformPositionOnly, siblingOrderOnlyNodes };
}

export function createNodeChangesGraph(getVersion = () => 0) {
  const changes = new Map<string, RecentNodeChange>();
  return {
    changes,
    getVersion,
    getRecentNodeChanges() {
      const snapshot = new Map(changes);
      changes.clear();
      return snapshot;
    },
  };
}
