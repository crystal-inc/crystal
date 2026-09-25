/**
 * Reads of the nodes that exist ONLY on the live `LocalScene` overlay — an
 * Option-drag's copy — for surfaces that must describe what a gesture is
 * currently carrying rather than what the document last committed.
 *
 * The committed-only companions live in `core/stores/scene` (`useSceneNode` /
 * `useSceneNodes`, and the store's own `graph` the layer tree walks) and stay
 * the default: Layers and the canvas accessibility mirror describe the
 * DOCUMENT, and a preview ghost has no place in either.
 *
 * Invalidation goes through `subscribeEffectiveSceneNode`, which already spans
 * the overlay, the overlay's own rebinds and a graph swap — so a caller never
 * combines a graph subscription with an overlay subscription itself.
 */

import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import {
  getCurrentEffectiveNode,
  subscribeEffectiveSceneNode,
} from '@/features/editor/core/engine/currentLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';

const NOOP_UNSUB = () => {};
const EMPTY_NODES: readonly BaseNode[] = Object.freeze([]);

/**
 * The ghosts among `ids`, in the order asked for: ids the committed graph
 * already has are skipped, and so are ids nothing draws.
 *
 * Committed ids are skipped rather than read through the overlay because an
 * overridden real node is merged into a FRESH object on every read, which no
 * `useSyncExternalStore` snapshot can be stable over. A ghost is replaced
 * wholesale on every overlay write, so element-wise `Object.is` is exact.
 */
export function useOverlayOnlySceneNodes(
  ids: readonly string[],
): readonly BaseNode[] {
  const cacheRef = useRef<readonly BaseNode[]>(EMPTY_NODES);
  const idsKey = ids.join(',');
  return useSyncExternalStore(
    useCallback(
      (notify) => {
        if (ids.length === 0) return NOOP_UNSUB;
        const unsubscribes = ids.map((id) =>
          subscribeEffectiveSceneNode(id, notify),
        );
        return () => {
          for (const unsubscribe of unsubscribes) unsubscribe();
        };
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
      [idsKey],
    ),
    useCallback(() => {
      const committed = useSceneStore.getState().graph;
      const next: BaseNode[] = [];
      for (const id of ids) {
        if (committed?.getNode(id)) continue;
        const node = getCurrentEffectiveNode(id);
        if (node) next.push(node);
      }
      const previous = cacheRef.current;
      if (
        previous.length === next.length &&
        previous.every((node, index) => Object.is(node, next[index]))
      ) {
        return previous;
      }
      cacheRef.current = next.length === 0 ? EMPTY_NODES : next;
      return cacheRef.current;
      // eslint-disable-next-line react-hooks/exhaustive-deps -- idsKey is the stable proxy for the ids array
    }, [idsKey]),
  );
}
