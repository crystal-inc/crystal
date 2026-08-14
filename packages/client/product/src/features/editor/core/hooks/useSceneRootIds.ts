import { useCallback, useSyncExternalStore } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';

const EMPTY_IDS: readonly string[] = Object.freeze([]);
const NOOP_UNSUBSCRIBE = () => {};

/**
 * Root-layer ids with a direct SceneGraph subscription. `getRootIds()` is
 * reference-stable until the root child list changes, so it is safe as a
 * `useSyncExternalStore` snapshot without subscribing to a global version.
 */
export function useSceneRootIds(): readonly string[] {
  const graph = useSceneStore((state) => state.graph);
  return useSyncExternalStore(
    useCallback(
      (callback) =>
        graph ? graph.subscribeChildren(null, callback) : NOOP_UNSUBSCRIBE,
      [graph],
    ),
    useCallback(() => graph?.getRootIds() ?? EMPTY_IDS, [graph]),
  );
}
