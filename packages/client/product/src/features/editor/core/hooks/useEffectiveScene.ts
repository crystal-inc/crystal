/**
 * Reads of nodes that exist ONLY on the live `LocalScene` overlay (e.g. an
 * Option-drag copy). Layers and the accessibility mirror stay on the committed
 * graph, where a preview ghost has no place.
 */

import { useCallback, useSyncExternalStore } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import {
  getCurrentEffectiveNode,
  subscribeEffectiveSceneNode,
} from '@/features/editor/core/engine/currentLocalScene';
import { useCanvasPorts } from './useCanvasState';
import { useSceneNodeSnapshotCache } from './sceneNodeSubscriptions';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';

const NOOP_UNSUB = () => {};

/**
 * The ghosts among `ids`, in order. Committed ids are skipped: an overridden real
 * node merges into a fresh object per read, which no snapshot can be stable over.
 */
export function useOverlayOnlySceneNodes(
  ids: readonly string[],
): readonly BaseNode[] {
  const session = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  const cache = useSceneNodeSnapshotCache();
  const idsKey = ids.join(',');
  return useSyncExternalStore(
    useCallback(
      (notify) => {
        if (ids.length === 0) return NOOP_UNSUB;
        const unsubscribes = ids.map((id) =>
          session
            ? session.subscribeEffectiveNode(id, notify)
            : subscribeEffectiveSceneNode(id, notify),
        );
        return () => {
          for (const unsubscribe of unsubscribes) unsubscribe();
        };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
      [idsKey, session, ports],
    ),
    useCallback(() => {
      const committed = ports.scene.getState().graph;
      const next: BaseNode[] = [];
      for (const id of ids) {
        if (committed?.getNode(id)) continue;
        const node = session
          ? session.getEffectiveNode(id)
          : getCurrentEffectiveNode(id);
        if (node) next.push(node);
      }
      return cache.read(next, session ?? ports, committed, idsKey);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    }, [idsKey, session, ports, cache]),
  );
}
