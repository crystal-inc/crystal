import { useCallback, useState, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
const NOOP_UNSUB = () => {};
export function useSceneNodeFromGraph(
  graph: SceneGraph | null,
  nodeId: string,
): BaseNode | undefined {
  return useSyncExternalStore(
    useCallback(
      (cb) => (graph ? graph.subscribeNode(nodeId, cb) : NOOP_UNSUB),
      [graph, nodeId],
    ),
    useCallback(() => graph?.getNode(nodeId), [graph, nodeId]),
  );
}

/**
 * Multi-node companion to `useSceneNode`. Subscribes to every id via
 * `graph.subscribeNode(id, cb)` — precise updates (no spurious re-renders
 * when unrelated nodes change), no `version`-selector caching pitfall.
 * Missing ids are filtered out.
 *
 * The snapshot is reference-stable across renders when the underlying node
 * shadows haven't changed — required because `useSyncExternalStore` uses
 * `Object.is` to detect updates, and a fresh array each call would cause an
 * infinite re-render loop. Engine's shadow cache reuses node refs across
 * unchanged batches, so element-wise `Object.is` comparison suffices.
 *
 * `ids.join(',')` is the cheap stable key — `ids` array identity may change
 * across renders, the joined string is what we actually care about.
 */
const EMPTY_NODES: readonly BaseNode[] = Object.freeze([]);
export function useSceneNodesFromGraph(
  graph: SceneGraph | null,
  ids: readonly string[],
): readonly BaseNode[] {
  const cache = useSceneNodeSnapshotCache();
  const idsKey = ids.join(',');
  return useSyncExternalStore(
    useCallback(
      (cb) => {
        if (!graph) return NOOP_UNSUB;
        const unsubs = ids.map((id) => graph.subscribeNode(id, cb));
        return () => {
          for (const u of unsubs) u();
        };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
      [graph, idsKey],
    ),
    useCallback(() => {
      if (!graph) return cache.read(EMPTY_NODES, graph, null, idsKey);
      const next: BaseNode[] = [];
      for (const id of ids) {
        const n = graph.getNode(id);
        if (n) next.push(n);
      }
      return cache.read(next, graph, null, idsKey);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    }, [graph, idsKey, cache]),
  );
}

/**
 * Owner: one mounted snapshot hook. Capacity: one array, at most the requested ids.
 * Valid until source/graph/ids or node references change; cleared on invalidation,
 * disposed at teardown. Construction is pure; StrictMode setup recreates a disposed scope.
 */
function createSceneNodeSnapshotCache() {
  let scope = createCacheScope();
  let snapshot = scope.slot<readonly BaseNode[]>(EMPTY_NODES);
  let source: unknown;
  let graph: unknown;
  let idsKey: string | undefined;
  return {
    mount() {
      if (!scope.disposed) return;
      scope = createCacheScope();
      snapshot = scope.slot(EMPTY_NODES);
    },
    dispose() {
      scope.dispose();
      source = graph = idsKey = undefined;
    },
    read(
      next: readonly BaseNode[],
      nextSource: unknown,
      nextGraph: unknown,
      nextIdsKey: string,
    ) {
      if (scope.disposed) return EMPTY_NODES;
      if (
        source !== nextSource ||
        graph !== nextGraph ||
        idsKey !== nextIdsKey
      ) {
        scope.clear();
        source = nextSource;
        graph = nextGraph;
        idsKey = nextIdsKey;
      }
      const previous = snapshot.current;
      if (
        previous.length === next.length &&
        previous.every((node, index) => Object.is(node, next[index]))
      )
        return previous;
      snapshot.current = next.length === 0 ? EMPTY_NODES : next;
      return snapshot.current;
    },
  };
}

export function useSceneNodeSnapshotCache() {
  const [cache] = useState(createSceneNodeSnapshotCache);
  useMountEffect(() => {
    cache.mount();
    return () => cache.dispose();
  });
  return cache;
}
