import { use } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useDocumentSync } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { WorkSpaceContext } from '@/features/editor/templates/primary/WorkSpaceContext';
import type { CommentHandOffControl } from '../ui/CommentThreadPopover';
import { useCommentUiStore } from './commentUiStore';
import { handOffThread } from './handOffThread';

/** Sessions this client handed threads to, so their chat can be opened before it is listed. */
const startedHere = new Set<string>();

/**
 * The "Hand to agent" control of one thread: `null` where no agent is
 * available. A started hand-off opens the AI panel on its chat; while it runs
 * the button is disabled; a hand-off that cannot start says why.
 */
export function useCommentHandOff(
  threadId: string,
): CommentHandOffControl | null {
  const service = useOptionalAgentSessionService();
  const doc = useWorkspaceDoc();
  const documentSync = useDocumentSync();
  const workSpace = use(WorkSpaceContext);
  const running = useCommentUiStore((state) =>
    state.handOffs.includes(threadId),
  );
  if (!service) return null;
  const canOpen = (sessionId: string) =>
    startedHere.has(sessionId) ||
    (workSpace?.sessions.some((session) => session.id === sessionId) ?? false);
  return {
    running,
    start() {
      const store = useCommentUiStore.getState();
      if (store.handOffs.includes(threadId)) return;
      store.setHandOffRunning(threadId, true);
      const done = () =>
        useCommentUiStore.getState().setHandOffRunning(threadId, false);
      void handOffThread(
        service,
        doc,
        threadId,
        documentSync
          ? { waitForReady: (id) => documentSync.waitForReady(id) }
          : {},
      ).then(
        (result) => {
          if (result.kind === 'failed') {
            notify(result.message, { severity: 'error' });
            done();
            return;
          }
          startedHere.add(result.sessionId);
          workSpace?.showSession(result.sessionId);
          void result.finished.finally(done);
        },
        (error: unknown) => {
          console.error('[comments] hand-off failed', error);
          done();
        },
      );
    },
    ...(workSpace
      ? {
          openChat: (sessionId: string) => {
            if (canOpen(sessionId)) workSpace.showSession(sessionId);
          },
          canOpenChat: canOpen,
        }
      : {}),
  };
}
