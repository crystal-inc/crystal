import { useMemo } from 'react';
import type { CodeSyncResult } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';

interface CodeCanvasWork {
  readonly sessionId?: string;
  readonly codeWork?: boolean;
}

export type CodeCanvasSyncStatus =
  | NonNullable<CodeSyncResult['status']>
  | 'working';

export function getCodeCanvasSyncStatus(
  work: CodeCanvasWork | undefined,
  mapping: CodeSyncResult | undefined,
): CodeCanvasSyncStatus | null {
  return work ? 'working' : (mapping?.status ?? null);
}

/** The canvas and Layers agree on which nodes are covered by active work. */
export function useCodeCanvasWork(
  document: WorkspaceDoc,
  pageId: string | null,
): ReadonlyMap<string, CodeCanvasWork> {
  const runs = useAgentCanvasRuns(pageId === null ? null : document);
  return useMemo(() => {
    const work = new Map<string, CodeCanvasWork>();
    if (pageId === null) return work;

    for (const run of runs) {
      const sessionId = run.taskSessionId;
      if ((!run.codeWork && !run.frameWork) || !sessionId) continue;
      const targets = run.codeWorkTargets ?? run.frameTargets;
      const ids = targets
        ? targets
            .filter((target) => target.pageId === pageId)
            .map((target) => target.nodeId)
        : (run.assignedFrameIds ??
          (run.pageIds.includes(pageId) ? run.frameIds : []));
      for (const id of ids) {
        if (run.codeWork || !work.get(id)?.codeWork) {
          work.set(id, { sessionId, codeWork: run.codeWork });
        }
      }
    }

    return work;
  }, [pageId, runs]);
}
