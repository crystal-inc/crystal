import { useCallback, useRef, useSyncExternalStore } from 'react';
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
  const cacheRef = useRef<readonly BaseNode[]>(EMPTY_NODES);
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
      if (!graph) {
        if (cacheRef.current !== EMPTY_NODES) cacheRef.current = EMPTY_NODES;
        return cacheRef.current;
      }
      const next: BaseNode[] = [];
      for (const id of ids) {
        const n = graph.getNode(id);
        if (n) next.push(n);
      }
      const prev = cacheRef.current;
      if (
        prev.length === next.length &&
        prev.every((n, i) => Object.is(n, next[i]))
      ) {
        return prev;
      }
      cacheRef.current = next;
      return next;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    }, [graph, idsKey]),
  );
}
