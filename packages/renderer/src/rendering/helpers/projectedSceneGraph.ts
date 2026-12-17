import {
  visitSceneHierarchy,
  nodeTextBody,
  placementOfNode,
  textBodyAccess,
} from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/** Each projected view's source graph, kept exactly as long as the view. */
const sources = new WeakMap<SceneGraphLike, SceneGraphLike>();

/** The committed graph under a chain of projected views (LocalScene, Presence,
 * previews): what a gesture encoded its transport against. */
export function committedSceneGraph(graph: SceneGraphLike): SceneGraphLike {
  let current = graph;
  for (let next = sources.get(current); next; next = sources.get(current))
    current = next;
  return current;
}

/**
 * A read-only `SceneGraphLike` whose nodes come back CHANGED, built from the
 * one thing that actually differs between such views: how a single node is
 * projected.
 *
 * Every reader that walks a graph reaches nodes through more than `getNode`:
 * `getParent`, `getChildren`, `getAncestors`, `getDescendants` and
 * `getAllNodes` all hand back nodes too, and a view that projected only the
 * first would answer one way to a hit test and another way to a bounds walk.
 * Restating those five per view is how such a gap gets left, so they are
 * derived here, once, from the projection, and a view says only what it does
 * to a node.
 *
 * The input graph supplies topology unless a preview supplies effective child
 * order, roots and enumeration. Derived hierarchy reads always use that same
 * topology and node projection, so hit testing and bounds walks cannot diverge.
 * Projection lifetime and any memoization remain owned by the caller.
 */
export function projectedSceneGraph(
  graph: SceneGraphLike,
  project: (id: string) => BaseNode | undefined,
  reads: Partial<
    Pick<
      SceneGraphLike,
      | 'getChildIds'
      | 'getChildEntries'
      | 'getRootIds'
      | 'getAllNodes'
      | 'getNodeCount'
    >
  > = {},
): SceneGraphLike {
  const getChildIds =
    reads.getChildIds ?? ((id: string | null) => graph.getChildIds(id));
  const getChildren = (parentId: string): BaseNode[] =>
    getChildIds(parentId)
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
    visitSceneHierarchy(getChildren(id), (child) => {
      descendants.push(child);
      return getChildren(child.id);
    });
    return descendants;
  };

  const view = Object.assign(Object.create(graph) as SceneGraphLike, {
    // A projection may hide nodes. Its backing graph's count is only valid
    // when the projection explicitly preserves membership.
    getNodeCount: () => undefined,
    ...reads,
    captureSettledChildOrder: () => undefined,
    // A projected node's body is the one the projection hands out, so text
    // bodies are projected exactly like every other node read.
    ...textBodyAccess((id) => nodeTextBody(project(id))),
    getNode: project,
    getNodePlacement: (id: string) => placementOfNode(project(id)),
    getNodeLive: project,
    getParent,
    getChildren,
    getAncestors,
    getDescendants,
    getAllNodes:
      reads.getAllNodes ??
      (() =>
        new Map(
          [...graph.getAllNodes()].flatMap(([id]) => {
            const node = project(id);
            return node ? [[id, node] as const] : [];
          }),
        )),
  });
  sources.set(view, graph);
  return view;
}
