import { useMemo } from 'react';
import type { CodeSyncResult } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { useAgentCanvasRuns } from '@/features/agent/hooks/useAgentCanvasRuns';
import {
  isCodeCanvasBuildInProgress,
  type CodeCanvasBuild,
} from './codeCanvasBuilds';

interface CodeCanvasWork {
  readonly sessionId?: string;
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
  builds: ReadonlyMap<string, CodeCanvasBuild>,
): ReadonlyMap<string, CodeCanvasWork> {
  const runs = useAgentCanvasRuns(pageId === null ? null : document);
  return useMemo(() => {
    const work = new Map<string, CodeCanvasWork>();
    if (pageId === null) return work;

    for (const run of runs) {
      const sessionId = run.taskSessionId;
      if ((!run.codeWork && !run.frameWork) || !sessionId) continue;
      const ids = run.frameTargets
        ? run.frameTargets
            .filter((target) => target.pageId === pageId)
            .map((target) => target.nodeId)
        : (run.assignedFrameIds ??
          (run.pageIds.includes(pageId) ? run.frameIds : []));
      for (const id of ids) work.set(id, { sessionId });
    }

    for (const [id, build] of builds) {
      if (build.phase !== 'paused' && isCodeCanvasBuildInProgress(build.phase))
        work.set(id, { sessionId: build.sessionId ?? undefined });
    }
    return work;
  }, [builds, pageId, runs]);
}
