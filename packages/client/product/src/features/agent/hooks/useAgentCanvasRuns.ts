import { useCallback, useSyncExternalStore } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import type { AgentCanvasRun } from '../application/agentCanvasActivity';

const EMPTY: readonly AgentCanvasRun[] = [];

/** Whether the agent of `sessionId` is writing to the canvas. */
export function hasSessionRun(
  runs: readonly AgentCanvasRun[],
  sessionId: string,
): boolean {
  return runs.some((run) => run.taskSessionId === sessionId);
}

/** Page and task chrome borrow the document's live run state. */
export function useAgentCanvasRuns(
  document: WorkspaceDoc,
): readonly AgentCanvasRun[] {
  const registry = useOptionalAgentSessionService()?.canvas;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!registry) return () => {};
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
    () => registry?.peek(document)?.getSnapshot().runs ?? EMPTY,
    [registry, document],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
