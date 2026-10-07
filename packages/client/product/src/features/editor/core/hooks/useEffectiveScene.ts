/**
 * Reads of nodes that exist ONLY on the live `LocalScene` overlay (e.g. an
 * Option-drag copy). Layers and the accessibility mirror stay on the committed
 * graph, where a preview ghost has no place.
 */

import { useCallback, useRef, useSyncExternalStore } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import {
  getCurrentEffectiveNode,
  subscribeEffectiveSceneNode,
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
  const cacheRef = useRef<readonly BaseNode[]>(EMPTY_NODES);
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
    }, [idsKey, session, ports]),
  );
}
