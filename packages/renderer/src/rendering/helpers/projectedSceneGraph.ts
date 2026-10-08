import { placementOfNode } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * A read-only `SceneGraphLike` whose nodes come back CHANGED, built from the
 * one thing that actually differs between such views: how a single node is
 * projected.
 *
 * Every reader that walks a graph reaches nodes through more than `getNode` —
 * `getParent`, `getChildren`, `getAncestors`, `getDescendants` and
 * `getAllNodes` all hand back nodes too, and a view that projected only the
 * first would answer one way to a hit test and another way to a bounds walk.
 * Restating those five per view is how such a gap gets left, so they are
 * derived here, once, from the projection — and a view says only what it does
 * to a node.
 *
 * TOPOLOGY IS THE INPUT GRAPH'S. Child order, parent links and the root list
 * read straight through, so this is for a view that changes what a node IS, not
 * where it sits.
 *
 * `project` must be idempotent-per-id within one view: it is called on demand,
 * not eagerly, so a projection that answered differently on two calls would let
 * two readers of the same node see two different nodes. Cache inside it if the
 * work is not cheap.
 *
 * TWO OLDER COPIES OF THIS SHAPE REMAIN. `effectiveSceneGraph` and
 * `effectiveInstanceRootGraph` next door each restate the five derived readers
 * by hand. Neither is migrated here because both would need the topology
 * override this deliberately does not take — `effectiveSceneGraph` reads child
 * order out of the `LocalScene` rather than the graph — and because rewriting
 * files a change did not otherwise touch is a decision to be asked for rather
 * than taken. Whoever adds that override should bring both across with it.
 */
export function projectedSceneGraph(
  graph: SceneGraphLike,
  project: (id: string) => BaseNode | undefined,
): SceneGraphLike {
  const getChildren = (parentId: string): BaseNode[] =>
    graph
      .getChildIds(parentId)
      .map(project)
      .filter((node): node is BaseNode => node !== undefined);
  const getParent = (id: string): BaseNode | null => {
    const parentId = project(id)?.parentId;
    return parentId ? (project(parentId) ?? null) : null;
  };
  const getAncestors = (id: string): BaseNode[] => {
    const ancestors: BaseNode[] = [];
    let current = getParent(id);
    while (current) {
      ancestors.push(current);
      current = getParent(current.id);
    }
    return ancestors;
  };
  const getDescendants = (id: string): BaseNode[] => {
    const descendants: BaseNode[] = [];
    const visit = (parentId: string): void => {
      for (const child of getChildren(parentId)) {
        descendants.push(child);
        visit(child.id);
      }
    };
    visit(id);
    return descendants;
  };

  return Object.assign(Object.create(graph) as SceneGraphLike, {
    getNode: project,
    getNodePlacement: (id: string) => placementOfNode(project(id)),
    getNodeLive: project,
    getParent,
    getChildren,
    getAncestors,
    getDescendants,
    getAllNodes: () =>
      new Map(
        [...graph.getAllNodes()].flatMap(([id]) => {
          const node = project(id);
          return node ? [[id, node] as const] : [];
        }),
      ),
  });
}
