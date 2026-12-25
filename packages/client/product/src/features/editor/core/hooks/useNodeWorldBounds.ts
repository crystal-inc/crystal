import { useMemo, useSyncExternalStore } from 'react';
import { getNodeWorldCornerBounds, type Bounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import { createCachedSnapshotSource } from '@repo/shared';

/** A node's world box, re-read when it or an ancestor changes. */
export function useNodeWorldBounds(
  graph: SceneGraph,
  nodeId: string,
): Bounds | null {
  const chainKey = [
    nodeId,
    ...graph.getAncestors(nodeId).map(({ id }) => id),
  ].join('\n');
  const source = useMemo(
    () =>
      createCachedSnapshotSource<Bounds | null>({
        // Owner: this node's subscription; one box.
        fallback: null,
        equal: (previous, next) =>
          previous === next ||
          (previous !== null &&
            next !== null &&
            previous.x === next.x &&
            previous.y === next.y &&
            previous.width === next.width &&
            previous.height === next.height),
        subscribe: (notify) =>
          graph.subscribeNodes(chainKey.split('\n'), notify),
        read: () => getNodeWorldCornerBounds(graph, nodeId),
      }),
    [graph, nodeId, chainKey],
  );
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}
