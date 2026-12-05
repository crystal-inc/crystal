import {
  createContext,
  use,
  useCallback,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCanvasSceneStore } from '../hooks/useCanvasState';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import {
  isReadyForDev,
  readyForDevCandidates,
  readyForDevScope,
  type ReadyForDevScope,
} from './readyForDev';

export const CodeCanvasReadyScope = createContext<ReadyForDevScope | null>(
  null,
);

export function useCodeCanvasReadyScope() {
  return use(CodeCanvasReadyScope);
}

export function useReadyForDevScope(enabled: boolean): ReadyForDevScope | null {
  const { document } = useCanvasSession();
  const graph = useCanvasSceneStore((state) => (enabled ? state.graph : null));
  const structuralVersion = useCanvasSceneStore((state) =>
    enabled ? state.structuralVersion : 0,
  );
  const candidates = useCanvasSceneStore(
    useShallow(({ graph }) => (enabled ? readyForDevCandidates(graph) : [])),
  );
  const subscribe = useCallback(
    (listener: () => void) =>
      enabled ? document.pluginData.subscribe(listener) : () => {},
    [document, enabled],
  );
  const selectionKey = useSyncExternalStore(subscribe, () =>
    JSON.stringify(candidates.filter((id) => isReadyForDev(document, id))),
  );
  return useMemo(
    () =>
      enabled
        ? readyForDevScope(
            graph,
            JSON.parse(selectionKey) as string[],
            candidates,
          )
        : null,
    // Graph identity is stable across changes to its hierarchy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, graph, selectionKey, structuralVersion, candidates],
  );
}
