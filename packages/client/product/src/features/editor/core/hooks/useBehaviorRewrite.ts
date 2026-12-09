import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { rewriteBehaviorEntry } from '@/features/editor/core/operations/behavior/rewriteBehaviorEntry';
import {
  behaviorRewriteKey,
  useBehaviorRewriteStore,
  type BehaviorRewriteStatus,
} from '@/features/editor/core/stores/behaviorRewrite';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { useCanvasPageStore } from './useCanvasState';

/** How long a failed rewrite's notice stays on its row. */
export const BEHAVIOR_REWRITE_FAILURE_MS = 8_000;

/**
 * Description edits of one layer's behavior entries, handed to the agent: a
 * committed description starts a NEW agent task that rewrites that one entry
 * (code, params, title) to match it. While the turn runs the entry reports
 * `running`; a failed turn reports its notice briefly, then the row is idle.
 */
export function useBehaviorRewrite(nodeId: string | undefined): {
  /** False without an agent service or document — the description is then read-only. */
  readonly available: boolean;
  status(entryId: string): BehaviorRewriteStatus | null;
  rewrite(entryId: string, description: string): void;
} {
  const service = useOptionalAgentSessionService();
  const doc = useOptionalWorkspaceDoc();
  const documentSync = useDocumentSync();
  const activePageId = useCanvasPageStore((state) => state.activePageId);
  const byEntry = useBehaviorRewriteStore((state) => state.byEntry);
  const documentId = doc?.id;
  const available = Boolean(service && documentId && nodeId);

  return {
    available,
    status(entryId) {
      if (!documentId || !nodeId) return null;
      return byEntry[behaviorRewriteKey(documentId, nodeId, entryId)] ?? null;
    },
    rewrite(entryId, description) {
      if (!service || !documentId || !nodeId) return;
      const key = behaviorRewriteKey(documentId, nodeId, entryId);
      const store = useBehaviorRewriteStore.getState();
      if (store.byEntry[key]?.kind === 'running') return;
      store.setStatus(key, { kind: 'running' });
      void rewriteBehaviorEntry(
        service,
        {
          documentId,
          pageId: activePageId || null,
          nodeId,
          entryId,
          description,
        },
        documentSync
          ? { waitForReady: (id) => documentSync.waitForReady(id) }
          : {},
      ).then((outcome) => {
        const { setStatus } = useBehaviorRewriteStore.getState();
        if (outcome.kind === 'completed') {
          setStatus(key, null);
          return;
        }
        const failed: BehaviorRewriteStatus = {
          kind: 'failed',
          message: outcome.message,
        };
        setStatus(key, failed);
        setTimeout(() => {
          const current = useBehaviorRewriteStore.getState();
          if (current.byEntry[key] === failed) current.setStatus(key, null);
        }, BEHAVIOR_REWRITE_FAILURE_MS);
      });
    },
  };
}
