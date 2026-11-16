import { useMemo } from 'react';
import { useStore } from 'zustand';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import {
  useCanvasSceneStore,
  useCanvasPageStore,
  useCanvasPorts,
} from '../hooks/useCanvasState';
import { useCanvasViewSelection } from '../hooks/useCanvasViewSelection';
import { readAgentCanvasFrameIds } from '@/features/agent/ui/agentCanvasGeometry';

/** Use the same pointing and selection as Design. A selected child names its outer screen. */
export function useCodeCanvasFrames() {
  const session = useCanvasSession();
  const selection = useCanvasViewSelection(session);
  const graph = useCanvasSceneStore((state) => state.graph);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const frameIds = useMemo(
    () =>
      graph && pageId
        ? readAgentCanvasFrameIds(session, [
            ...sceneSelectionNodeIds(selection),
          ])
        : [],
    [session, graph, pageId, selection],
  );
  return { session, frameIds, pageId };
}

export function useCodeCanvasCamera() {
  const { viewport, viewportSize } = useCanvasPorts();
  const x = useStore(viewport, (state) => state.x);
  const y = useStore(viewport, (state) => state.y);
  const scale = useStore(viewport, (state) => state.scale);
  const originX = useStore(viewportSize, (state) => state.originX);
  const originY = useStore(viewportSize, (state) => state.originY);
  return { x: x - originX, y: y - originY, scale };
}
