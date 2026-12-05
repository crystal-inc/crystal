import { useCallback, useMemo } from 'react';
import { codeSyncDesignKey } from '@repo/api-contracts';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { useCanvasPageStore } from '@/features/editor/core/hooks/useCanvasState';
import { useCodeModeOwner } from '@/features/editor/core/code-mode/CodeModeContext';
import {
  useCodeSyncDocument,
  useCodeSyncStatusesReady,
} from '@/features/editor/core/code-mode/CodeSyncContext';
import { useCodeCanvasWork } from '@/features/editor/core/code-mode/useCodeCanvasWork';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createReadyForDevProjection } from '@/features/editor/core/code-mode/createReadyForDevProjection';
import type { ReadyForDevScope } from '@/features/editor/core/code-mode/readyForDev';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { CodeCanvasOverlay } from './CodeCanvasOverlay';

export function CodeCanvasReadyView({
  scope,
  onOpenChat,
  selectOnEntry = false,
}: {
  scope: ReadyForDevScope;
  onOpenChat?(sessionId: string): void;
  selectOnEntry?: boolean;
}) {
  const session = useCanvasSession();
  const mode = useCodeModeOwner();
  const documentKey = useAgentDocumentKey(session.document.id);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const settingsReady = useCodeSyncStatusesReady();
  const sync = useCodeSyncDocument();
  const work = useCodeCanvasWork(
    session.document,
    selectOnEntry ? pageId : null,
  );
  const entries =
    sync?.documentId === session.document.id ? sync.entries : undefined;
  const automaticIds = useMemo(
    () =>
      !selectOnEntry || !settingsReady || !pageId
        ? []
        : scope.defaultSelectionIds.filter(
            (id) =>
              !work.has(id) &&
              !entries?.get(
                codeSyncDesignKey({ kind: 'node', nodeId: id, pageId }),
              )?.status,
          ),
    [
      entries,
      pageId,
      scope.defaultSelectionIds,
      selectOnEntry,
      settingsReady,
      work,
    ],
  );
  const projection = useMemo(
    () =>
      createReadyForDevProjection(
        session,
        selectOnEntry
          ? {
              documentKey,
              isInCode: () => !mode || mode.getMode() === 'code',
              canTrack: () =>
                !mode || (mode.getMode() === 'code' && mode.isCanvasEditable()),
            }
          : undefined,
      ),
    [session, selectOnEntry, documentKey, mode],
  );
  const attach = useCallback(
    (element: HTMLSpanElement | null) =>
      element ? projection.attach() : undefined,
    [projection],
  );
  const apply = useCallback(
    (element: HTMLSpanElement | null) => {
      if (element) projection.set(scope, pageId, automaticIds);
    },
    [projection, scope, pageId, automaticIds],
  );
  return (
    <>
      <span hidden ref={attach}>
        <span ref={apply} />
      </span>
      {scope.ids.size === 0 ? (
        <EmptyCanvasIntro instruction='Mark a frame or section as Ready for dev in Design.' />
      ) : onOpenChat ? (
        <CodeCanvasOverlay scope={scope} onOpenChat={onOpenChat} />
      ) : null}
    </>
  );
}
