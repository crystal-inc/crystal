import { useMemo, useSyncExternalStore } from 'react';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PresenceProvider } from '@repo/renderer';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';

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
    let revision = 0;
    return {
      getSnapshot: () => revision,
      subscribe(notify: () => void) {
        let unsubscribeScene: (() => void) | undefined;
        const invalidate = () => {
          revision += 1;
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
