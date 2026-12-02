import { useCallback, useSyncExternalStore } from 'react';
import { useCanvasSceneStore } from './useCanvasState';

const NOOP_UNSUBSCRIBE = () => {};

/**
 * The canvas shell only needs the transition between an empty and non-empty
 * scene. Additional root changes do not invalidate that answer.
 */
export function useSceneHasRootNodes(): boolean {
  const graph = useCanvasSceneStore((state) => state.graph);
  return useSyncExternalStore(
    useCallback(
      (callback) =>
        graph ? graph.subscribeChildren(null, callback) : NOOP_UNSUBSCRIBE,
      [graph],
    ),
    useCallback(() => (graph?.getRootIds().length ?? 0) > 0, [graph]),
  );
}
