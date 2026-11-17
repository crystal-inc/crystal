import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import {
  useCanvasSceneStore,
  useCanvasPageStore,
} from '../hooks/useCanvasState';
import { useCanvasViewSelection } from '../hooks/useCanvasViewSelection';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { isCodeCanvasFrame } from './codeCanvasFrame';
import { useCodeCanvasBuilds } from './useCodeCanvasBuilds';
import {
  isCodeCanvasBuildInProgress,
  type CodeCanvasBuild,
} from './codeCanvasBuilds';

/** Code actions consume explicit selection of visible, top-level frames. */
export function useCodeCanvasFrames() {
  const session = useCanvasSession();
  const selection = useCanvasViewSelection(session);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const documentKey = useAgentDocumentKey(session.document.id);
  const builds = useCodeCanvasBuilds();
  const frameBuilds = useMemo(() => {
    const result = new Map<string, CodeCanvasBuild>();
    for (const build of builds) {
      if (build.documentKey === documentKey && build.pageId === pageId)
        for (const id of build.frameIds) result.set(id, build);
    }
    return result;
  }, [builds, documentKey, pageId]);
  const picked = useMemo(
    () => [...sceneSelectionNodeIds(selection)],
    [selection],
  );
  const eligible = useCanvasSceneStore(
    useShallow(({ graph }) =>
      picked.filter((id) => isCodeCanvasFrame(graph?.getNode(id))),
    ),
  );
  const selectedIds = useMemo(() => new Set(eligible), [eligible]);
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
    pageId,
    documentKey,
    frameBuilds,
  };
}
