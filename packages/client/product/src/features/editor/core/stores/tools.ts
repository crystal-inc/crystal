import { create } from 'zustand';
import { observeFeature } from '@/features/product-analytics/core/observe';
import type { BaseNode } from '@repo/engine/nodes';
import { shouldCleanupNode } from '@repo/engine/operations';
import type { PreparedRasterImage } from '@/features/editor/core/images/stageImage';
import type { ToolId } from '@/features/editor/core/types/tools';
import { useEditingStore } from './editing';
import { useSceneStore } from './scene';
import { useSelectionStore } from './selection';

export interface PendingSvg {
  tree: BaseNode;
}

export type PendingDrop =
  | { kind: 'image'; payload: PreparedRasterImage }
  | { kind: 'svg'; payload: PendingSvg };

interface ToolState {
  activeTool: ToolId;
  activeSubTools: Record<string, string>;
  pendingDrop: PendingDrop | null;
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
  setPendingDrop: (drop: PendingDrop | null) => void;
  finishImagePlacement: () => void;
}

function exitActiveTextEditing(): void {
  const editing = useEditingStore.getState();
  if (editing.nodeId === null) return;
  const node = useSceneStore.getState().graph?.getNode(editing.nodeId);
  // A text an undo reopened is left as it was found; one that undo emptied is
  // removed like any other.
  if (editing.lastEntrySource === 'yjs' && !(node && shouldCleanupNode(node))) {
    editing.exitEditingSilently();
    return;
  }
  editing.exitEditing();
}

export const useToolStore = create<ToolState>((set, get) => ({
  activeTool: 'move',
  activeSubTools: {
    move: 'move',
    frame: 'frame',
    shapes: 'rect',
    pen: 'pen',
  },
  pendingDrop: null,

  setTool: (tool) => {
    const state = get();
    const toolChanged = state.activeTool !== tool;
    if (!toolChanged && state.pendingDrop === null) return;
    if (toolChanged) {
      exitActiveTextEditing();
      if (tool !== 'move') {
        useSelectionStore.getState().setHovered(null);
        if (tool !== 'image') observeFeature(`tool.${tool}`);
      }
    }
    set({ activeTool: tool, pendingDrop: null });
  },

  setSubTool: (tool, subTool) => {
    const state = get();
    const toolChanged =
      state.activeTool !== tool || state.activeSubTools[tool] !== subTool;
    if (!toolChanged && state.pendingDrop === null) return;
    if (toolChanged) {
      exitActiveTextEditing();
      if (tool !== 'move') {
        useSelectionStore.getState().setHovered(null);
        if (tool !== 'image') observeFeature(`tool.${tool}`);
      }
    }
    set((state) => ({
      activeTool: tool,
      activeSubTools: { ...state.activeSubTools, [tool]: subTool },
      pendingDrop: null,
    }));
  },

  setPendingDrop: (drop) =>
    set(
      drop ? { pendingDrop: drop, activeTool: 'image' } : { pendingDrop: null },
    ),

  finishImagePlacement: () => {
    const state = get();
    if (state.activeTool === 'image' && state.pendingDrop === null)
      state.setSubTool('move', 'move');
  },
}));
