import { useCallback, useMemo } from 'react';
import { codeSyncDesignKey } from '@repo/api-contracts';
import { useShallow } from 'zustand/react/shallow';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import {
  useCanvasSceneStore,
  useCanvasPageStore,
} from '../hooks/useCanvasState';
import { useCanvasViewSelection } from '../hooks/useCanvasViewSelection';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { isCodeCanvasTarget } from './codeCanvasFrame';
import { useCodeCanvasPageBuilds } from './useCodeCanvasBuilds';
import { isCodeCanvasBuildInProgress } from './codeCanvasBuilds';
import { useCodeSyncDocument } from './CodeSyncContext';

/** Bring to code consumes the eligible subset of the ordinary canvas selection. */
export function useCodeCanvasFrames() {
  const session = useCanvasSession();
  const selection = useCanvasViewSelection(session);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const documentKey = useAgentDocumentKey(session.document.id);
  const frameBuilds = useCodeCanvasPageBuilds(documentKey, pageId);
  const sync = useCodeSyncDocument();
  const entries =
    sync?.documentId === session.document.id ? sync.entries : undefined;
  const isInSync = useCallback(
    (nodeId: string) =>
      !!pageId &&
      entries?.get(codeSyncDesignKey({ kind: 'node', pageId, nodeId }))
        ?.status === 'in_sync',
    [entries, pageId],
  );
  const picked = useMemo(
    () => [...sceneSelectionNodeIds(selection)],
    [selection],
  );
  const eligible = useCanvasSceneStore(
    useShallow(({ graph }) =>
      picked.filter((id) => isCodeCanvasTarget(graph, graph?.getNode(id))),
    ),
  );
  const selectedIds = useMemo(
    () => new Set(eligible.filter((id) => !isInSync(id))),
    [eligible, isInSync],
  );
  const frameIds = useMemo(
    () =>
      [...selectedIds].filter(
        (id) => !isCodeCanvasBuildInProgress(frameBuilds.get(id)?.phase),
      ),
    [selectedIds, frameBuilds],
  );
  return {
    session,
    frameIds,
    selectedIds,
    onlyInSync: eligible.length > 0 && selectedIds.size === 0,
    isInSync,
    pageId,
    documentKey,
    frameBuilds,
  };
}
