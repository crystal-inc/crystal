import { useCallback, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import type { AgentCanvasRun } from '../application/agentCanvasActivity';

const EMPTY: readonly AgentCanvasRun[] = [];

/** Page and task chrome borrow the document's live run state. */
export function useAgentCanvasRuns(
  document: WorkspaceDoc | null,
): readonly AgentCanvasRun[] {
  const registry = useOptionalAgentSessionService()?.canvas;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!registry || !document) return () => {};
      const lease = registry.acquire(document);
      const off = lease.store.subscribe(listener);
      return () => {
        off();
        lease.release();
      };
    },
    [registry, document],
  );
  const getSnapshot = useCallback(
    () => (document && registry?.peek(document)?.getSnapshot().runs) ?? EMPTY,
    [registry, document],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
