import { create } from 'zustand';
import type { ToolId } from '@/features/editor/shared/types/tools';

export interface PendingImage {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
}

interface ToolState {
  activeTool: ToolId;
  activeSubTools: Record<string, string>;
  pendingImage: PendingImage | null;
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
  setPendingImage: (image: PendingImage | null) => void;
}

export const useToolStore = create<ToolState>((set) => ({
  activeTool: 'move',
  activeSubTools: {
    move: 'move',
    frame: 'frame',
    shapes: 'rectangle',
    pen: 'pen',
  },
  pendingImage: null,

  setTool: (tool) => set({ activeTool: tool, pendingImage: null }),

  setSubTool: (tool, subTool) =>
    set((state) => ({
      activeTool: tool,
      activeSubTools: { ...state.activeSubTools, [tool]: subTool },
      pendingImage: null,
    })),

  setPendingImage: (image) => set({ pendingImage: image }),
}));
