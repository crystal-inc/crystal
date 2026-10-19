import { useMemo, useSyncExternalStore } from 'react';
import { createCachedSnapshotSource } from '@repo/shared';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type { AuthoredProjectionDependency } from './useAuthoredEditProjection';

const EMPTY_NODES: readonly BaseNode[] = Object.freeze([]);

function subscribeNodes(
  graph: SceneGraph | null,
  ids: readonly string[],
  dependency: AuthoredProjectionDependency,
  notify: () => void,
): () => void {
  if (!graph) return () => {};
  let revision = graph.getNonPositionVersion();
  let complete = graph.hasCompleteShadowProjection();
  return graph.subscribeNodes(ids, () => {
    const nextRevision = graph.getNonPositionVersion();
    const nextComplete = graph.hasCompleteShadowProjection();
    const changed =
      dependency === 'all' ||
      nextRevision !== revision ||
      !nextComplete ||
      nextComplete !== complete;
    revision = nextRevision;
    complete = nextComplete;
    if (changed) notify();
  });
}

/** One cached snapshot and one precise subscription for the requested ids. */
export function useSceneNodesFromGraph(
  graph: SceneGraph | null,
  ids: readonly string[],
  dependency: AuthoredProjectionDependency = 'all',
): readonly BaseNode[] {
  const idsKey = ids.join(',');
  const source = useMemo(
    () =>
      createCachedSnapshotSource<readonly BaseNode[]>({
        // Owner: graph/id/dependency subscription; capacity at most ids.length.
        fallback: EMPTY_NODES,
        equal: (previous, next) =>
          previous.length === next.length &&
          previous.every((node, index) => Object.is(node, next[index])),
        subscribe: (notify) => subscribeNodes(graph, ids, dependency, notify),
        read: () => {
          if (!graph) return EMPTY_NODES;
          const next: BaseNode[] = [];
          for (const id of ids) {
            const node = graph.getNode(id);
            if (node) next.push(node);
          }
          return next.length === 0 ? EMPTY_NODES : next;
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the ordered id proxy
    [graph, idsKey, dependency],
  );
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}

export function useSceneNodeFromGraph(
  graph: SceneGraph | null,
  nodeId: string,
  dependency: AuthoredProjectionDependency = 'all',
): BaseNode | undefined {
  return useSceneNodesFromGraph(graph, [nodeId], dependency)[0];
}
