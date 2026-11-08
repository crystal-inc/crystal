import { useMountEffect } from '@repo/shared/react';
import { useLayoutEffect, useRef } from 'react';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useDocumentSync } from '../workspace/documentSync/DocumentSyncProvider';
import { getCurrentDoc } from '../engine/currentDoc';
import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';
import {
  runProjectPreviewTask,
  startProjectPreviewRecovery,
  type StartPreviewTask,
} from './startProjectPreviewRecovery';

/** Wait for the initial catalog so a cold model query is not mistaken for unavailable device execution. */
export function ProjectPreviewRecoveryBridge({
  startTask,
  getTaskModelId,
}: {
  startTask: StartPreviewTask;
  getTaskModelId(): Promise<string | null>;
}) {
  const modelsQuery = useAgentModels();
  return modelsQuery.isPending ? null : (
    <BoundProjectPreviewRecoveryBridge
      models={modelsQuery.data?.models ?? []}
      startTask={startTask}
      getTaskModelId={getTaskModelId}
    />
  );
}

function BoundProjectPreviewRecoveryBridge({
  models,
  startTask,
  getTaskModelId,
}: {
  models: readonly AgentSessionModelOption[];
  startTask: StartPreviewTask;
  getTaskModelId(): Promise<string | null>;
}) {
  const owner = useOptionalEditorTabsOwner();
  const doc = useWorkspaceDoc();
  const service = useOptionalAgentSessionService();
  const editor = useEditorSpace();
  const documentSync = useDocumentSync();
  const latest = useRef({
    doc,
    service,
    editor,
    documentSync,
    models,
    startTask,
    getTaskModelId,
  });
  useLayoutEffect(() => {
    latest.current = {
      doc,
      service,
      editor,
      documentSync,
      models,
      startTask,
      getTaskModelId,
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
        start(ref, snapshot, signal, onStarted) {
          const current = latest.current;
          if (lifetime.signal.aborted || !current.service)
            return Promise.resolve(false);
          const service = current.service;
          return startProjectPreviewRecovery(
            {
              doc: current.doc,
              models: current.models,
              getPreferredModelId: current.getTaskModelId,
              editor: current.editor
                ? {
                    getVisibleContents: current.editor.getVisibleContents,
                  }
                : null,
              runTask: (content, model, active) =>
                runProjectPreviewTask(
                  service,
                  model,
                  content,
                  active,
                  current.startTask,
                  {
                    documentId: ref.workspaceId,
                    models: current.models,
                    canContinue: () =>
                      getCurrentDoc() === current.doc &&
                      isWorkspaceEditable(current.doc) &&
                      owner.previews.entry(ref).getSnapshot().runtime.phase ===
                        'failed' &&
                      !!current.editor
                        ?.getVisibleContents()
                        .some(
                          ({ adapter }) =>
                            !adapter.signal.aborted &&
                            adapter.browser?.workspaceId === ref.workspaceId &&
                            adapter.browser.codeProject?.id === ref.id,
                        ),
                  },
                ),
              ...(current.documentSync
                ? {
                    waitForReady: (documentId: string) =>
                      current.documentSync!.waitForReady(documentId),
                  }
                : {}),
            },
            ref,
            snapshot,
            signal,
            onStarted,
          );
        },
      });
    });
    return () => {
      lifetime.abort();
      unbind();
    };
  });

  return null;
}
