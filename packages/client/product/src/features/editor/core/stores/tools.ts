import { create } from 'zustand';
import { observeFeature } from '@/features/product-analytics/core/observe';
import type { BaseNode } from '@repo/engine/nodes';
import type { ToolId } from '@/features/editor/core/types/tools';
import { useEditingStore } from './editing';
import { useSelectionStore } from './selection';

export interface PendingImage {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface PendingSvg {
  tree: BaseNode;
}

export type PendingDrop =
  | { kind: 'image'; payload: PendingImage }
  | { kind: 'svg'; payload: PendingSvg };

interface ToolState {
  activeTool: ToolId;
  activeSubTools: Record<string, string>;
  pendingDrop: PendingDrop | null;
  /**
   * The canvas is being PRESENTED (a prototype played) rather than edited:
   * the move tool is held, nothing is selected or hovered, and the renderer
   * draws no editor chrome.
   */
  presenting: boolean;
  setPresenting: (presenting: boolean) => void;
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
  setPendingDrop: (drop: PendingDrop | null) => void;
  finishImagePlacement: () => void;
}

function exitActiveTextEditing(): void {
  const editing = useEditingStore.getState();
  if (editing.nodeId === null) return;
  if (editing.lastEntrySource === 'yjs') {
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
  presenting: false,

  setPresenting: (presenting) => {
    if (get().presenting === presenting) return;
    if (presenting) {
      exitActiveTextEditing();
      const selection = useSelectionStore.getState();
      selection.setHovered(null);
      selection.clearSelection();
      set({
        presenting,
        activeTool: 'move',
        activeSubTools: { ...get().activeSubTools, move: 'move' },
        pendingDrop: null,
      });
      return;
    }
    set({ presenting });
  },

  setTool: (tool) => {
    const state = get();
    // While presenting, the tool is held at move: no tool edits a played canvas.
    if (state.presenting) return;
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
    if (state.presenting) return;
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
    get().presenting
      ? undefined
      : set(
          drop
            ? { pendingDrop: drop, activeTool: 'image' }
            : { pendingDrop: null },
        ),

  finishImagePlacement: () => {
    const state = get();
    if (state.activeTool === 'image' && state.pendingDrop === null)
      state.setSubTool('move', 'move');
  },
}));
