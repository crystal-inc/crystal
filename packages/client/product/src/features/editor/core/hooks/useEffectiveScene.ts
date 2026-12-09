/**
 * Reads of nodes that exist ONLY on the live `LocalScene` overlay (e.g. an
 * Option-drag copy). Layers and the accessibility mirror stay on the committed
 * graph, where a preview ghost has no place.
 */

import { useMemo, useSyncExternalStore } from 'react';
import { createCachedSnapshotSource } from '@repo/shared';
import type { PresenceProvider } from '@repo/renderer';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import type { BaseNode } from '@repo/engine/nodes';
import {
  getCurrentEffectiveNode,
  subscribeEffectiveSceneNodes,
} from '@/features/editor/core/engine/currentLocalScene';
import { useCanvasPorts } from './useCanvasState';
import { useOptionalCanvasSession } from '../workspace/CanvasSessionContext';

const NOOP_UNSUB = () => {};
const EMPTY_NODES: readonly BaseNode[] = Object.freeze([]);

/**
 * The ghosts among `ids`, in order. Committed ids are skipped: an overridden real
 * node merges into a fresh object per read, which no snapshot can be stable over.
 */
export function useOverlayOnlySceneNodes(
  ids: readonly string[],
): readonly BaseNode[] {
  const session = useOptionalCanvasSession();
  const ports = useCanvasPorts();
  const idsKey = ids.join(',');
  const source = useMemo(
    () =>
      createCachedSnapshotSource<readonly BaseNode[]>({
        // Owner: overlay/ID subscription; at most ids.length latest ghost nodes.
        fallback: EMPTY_NODES,
        equal: (previous, next) =>
          previous.length === next.length &&
          previous.every((node, index) => Object.is(node, next[index])),
        subscribe: (notify) =>
          ids.length === 0
            ? NOOP_UNSUB
            : session
              ? session.subscribeEffectiveNodes(ids, notify)
              : subscribeEffectiveSceneNodes(ids, notify),
        read: () => {
          const committed = ports.scene.getState().graph;
          const next: BaseNode[] = [];
          for (const id of ids) {
            if (committed?.getNode(id)) continue;
            const node = session
              ? session.getEffectiveNode(id)
              : getCurrentEffectiveNode(id);
            if (node) next.push(node);
          }
          return next.length === 0 ? EMPTY_NODES : next;
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    [idsKey, session, ports],
  );
  return useSyncExternalStore(
    source.subscribe,
    source.getSnapshot,
    source.getSnapshot,
  );
}

/** Selected-node invalidation, including committed nodes with private geometry. */
export function useEffectiveSceneRevision(
  ids: readonly string[],
  presence: PresenceProvider,
  graph: SceneGraphLike | null,
): number {
  const idsKey = JSON.stringify(ids);
  const store = useMemo(() => {
    // Subscription state, not a node cache: the snapshot is a stable primitive.
    // Each subscription owns its listeners and can be replayed after cleanup.
    const selected = new Set(ids);
    const counter = { revision: 0 };
    return {
      getSnapshot: () => counter.revision,
      subscribe(notify: () => void) {
        let unsubscribeScene: (() => void) | undefined;
        const invalidate = () => {
          counter.revision += 1;
          notify();
        };
        const bind = () => {
          unsubscribeScene?.();
          const scene = getCurrentLocalScene(presence);
          unsubscribeScene =
            graph && scene?.isBasedOn(graph)
              ? scene.subscribe((change) => {
                  if (change.affectedIds.some((id) => selected.has(id)))
                    invalidate();
                })
              : undefined;
        };
        const unsubscribeCurrent = subscribeCurrentLocalScene(() => {
          bind();
          invalidate();
        }, presence);
        bind();
        // Cover changes between render and subscription, including replay.
        invalidate();
        return () => {
          unsubscribeCurrent();
          unsubscribeScene?.();
        };
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey captures exact selected IDs
  }, [idsKey, presence, graph]);
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
