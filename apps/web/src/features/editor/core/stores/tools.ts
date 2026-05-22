import { create } from 'zustand';
import type { BaseNode } from '@repo/engine/nodes';
import type { ToolId } from '@/features/editor/core/types/tools';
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
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
  setPendingDrop: (drop: PendingDrop | null) => void;
}

export const useToolStore = create<ToolState>((set) => ({
  activeTool: 'move',
  activeSubTools: {
    move: 'move',
    frame: 'frame',
    shapes: 'rect',
    pen: 'pen',
  },
  pendingDrop: null,

  setTool: (tool) => {
    if (tool !== 'move') useSelectionStore.getState().setHovered(null);
    set({ activeTool: tool, pendingDrop: null });
  },

  setSubTool: (tool, subTool) => {
    if (tool !== 'move') useSelectionStore.getState().setHovered(null);
    set((state) => ({
      activeTool: tool,
      activeSubTools: { ...state.activeSubTools, [tool]: subTool },
      pendingDrop: null,
    }));
  },

  setPendingDrop: (drop) => set({ pendingDrop: drop }),
}));
