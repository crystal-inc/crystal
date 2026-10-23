import { useMountEffect } from '@repo/shared/react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useAgentSessions } from '@/features/agent/queries/useAgentSessions';
import { useWorkSpace } from '../../templates/primary/WorkSpaceContext';
import { getCurrentDoc } from '../engine/currentDoc';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useDocumentSync } from '../workspace/documentSync/DocumentSyncProvider';
import { startProjectPreviewRecovery } from './startProjectPreviewRecovery';

/** Wait for the initial catalog so a cold model query is not mistaken for unavailable device execution. */
export function ProjectPreviewRecoveryBridge() {
  const modelsQuery = useAgentModels();
  return modelsQuery.isPending ? null : (
    <BoundProjectPreviewRecoveryBridge
      models={modelsQuery.data?.models ?? []}
    />
  );
}

function BoundProjectPreviewRecoveryBridge({
  models,
}: {
  models: readonly AgentSessionModelOption[];
}) {
  const owner = useOptionalEditorTabsOwner();
  const doc = useWorkspaceDoc();
  const workSpace = useWorkSpace();
  const editor = useEditorSpace();
  const documentSync = useDocumentSync();
  const sessionsQuery = useAgentSessions(doc.id);
  const [requestedSession, setRequestedSession] = useState<string | null>(null);
  const latest = useRef({
    doc,
    workSpace,
    editor,
    documentSync,
    models,
    sessionsQuery,
  });
  useLayoutEffect(() => {
    latest.current = {
      doc,
      workSpace,
      editor,
      documentSync,
      models,
      sessionsQuery,
    };
  });

  useMountEffect(() => {
    if (!owner) return;
    const lifetime = new AbortController();
    let unbind = () => {};
    // A replayed mount must not claim the project before its real binding exists.
    queueMicrotask(() => {
      if (lifetime.signal.aborted) return;
      unbind = owner.previews.bindRecovery(doc.id, {
        start(ref, snapshot, signal) {
          const current = latest.current;
          return startProjectPreviewRecovery(
            {
              doc: current.doc,
              models: current.models,
              editor: current.editor
                ? {
                    getAnchor: current.editor.getAnchor,
                    getPanes: current.editor.getPanes,
                    getMaximizedPaneId: () =>
                      current.editor!.layoutOwner.getSnapshot().maximizedPaneId,
                  }
                : null,
              startChat: current.workSpace.startChat,
              ...(current.documentSync
                ? {
                    waitForReady: (documentId: string) =>
                      current.documentSync!.waitForReady(documentId),
                  }
                : {}),
            },
            ref,
            snapshot,
            AbortSignal.any([signal, lifetime.signal]),
          );
        },
        open(sessionId) {
          if (lifetime.signal.aborted || getCurrentDoc() !== doc) return;
          setRequestedSession(sessionId);
          if (
            !latest.current.workSpace.sessions.some(
              (session) => session.id === sessionId,
            )
          )
            void latest.current.sessionsQuery.refetch().catch(() => {
              if (!lifetime.signal.aborted)
                setRequestedSession((current) =>
                  current === sessionId ? null : current,
                );
            });
        },
      });
    });
    return () => {
      lifetime.abort();
      unbind();
    };
  });

  // Mount only when the existing session is listed; selection never creates a replacement chat.
  return requestedSession &&
    workSpace.sessions.some((session) => session.id === requestedSession) ? (
    <OpenRecoverySession
      key={requestedSession}
      open={() => {
        if (getCurrentDoc() === doc) workSpace.selectSession(requestedSession);
        setRequestedSession(null);
      }}
    />
  ) : null;
}

function OpenRecoverySession({ open }: { open(): void }) {
  useMountEffect(open);
  return null;
}
