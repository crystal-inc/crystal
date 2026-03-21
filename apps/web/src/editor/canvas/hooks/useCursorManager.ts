import { useEffect } from 'react';
import type Konva from 'konva';
import { useToolStore } from '@/store/tools';

const CREATION_TOOLS = new Set(['frame', 'shapes', 'pen', 'text']);

export function getDefaultCursor(): string {
  const { activeTool, activeSubTools } = useToolStore.getState();
  if (activeTool === 'move' && activeSubTools.move === 'hand') return 'grab';
  if (CREATION_TOOLS.has(activeTool)) return 'crosshair';
  return 'default';
}

export function useCursorManager(stageRef: React.RefObject<Konva.Stage | null>) {
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const container = stage.container();

    const unsub = useToolStore.subscribe(() => {
      container.style.cursor = getDefaultCursor();
    });

    container.style.cursor = getDefaultCursor();
    return unsub;
  }, [stageRef]);

  return {
    setTemporaryCursor: (cursor: string) => {
      const stage = stageRef.current;
      if (stage) stage.container().style.cursor = cursor;
    },
    resetCursor: () => {
      const stage = stageRef.current;
      if (stage) stage.container().style.cursor = getDefaultCursor();
    },
  };
}
