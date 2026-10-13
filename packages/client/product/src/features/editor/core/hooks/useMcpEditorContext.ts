import { useCallback } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { useCanvasPorts } from './useCanvasState';
import { findScenePage } from '../engine/scenePage';

/** An attached tool session reads only its own canonical page and current view selection. */
export function useMcpEditorContext(document: WorkspaceDoc) {
  const ports = useCanvasPorts();
  return useCallback(() => {
    const graph = ports.scene.getState().graph;
    return {
      pageId: graph ? (findScenePage(document, graph)?.id ?? null) : null,
      selectedIds: [
        ...sceneSelectionNodeIds(ports.selection.getState().selection),
      ].slice(0, 256),
    };
  }, [document, ports]);
}
