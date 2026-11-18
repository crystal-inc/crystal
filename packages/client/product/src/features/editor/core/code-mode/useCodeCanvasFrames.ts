import { useMemo } from 'react';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useCanvasPageStore } from '../hooks/useCanvasState';
import { useCanvasViewSelection } from '../hooks/useCanvasViewSelection';
import { useCodeCanvasReadyScope } from './CodeCanvasReadyScope';

export function useCodeCanvasFrames() {
  const session = useCanvasSession();
  const readyScope = useCodeCanvasReadyScope();
  const selection = useCanvasViewSelection(session);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const selectedIds = useMemo(
    () => sceneSelectionNodeIds(selection),
    [selection],
  );
  return { session, pageId, selectedIds, readyScope };
}
