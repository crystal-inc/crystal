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
  pencilSmoothing: number;
  pendingImage: PendingImage | null;
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
  setPencilSmoothing: (value: number) => void;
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
  pencilSmoothing: 50,
  pendingImage: null,

  setPencilSmoothing: (value) => set({ pencilSmoothing: value }),

  setTool: (tool) => set({ activeTool: tool, pendingImage: null }),

  setSubTool: (tool, subTool) =>
    set((state) => ({
      activeTool: tool,
      activeSubTools: { ...state.activeSubTools, [tool]: subTool },
      pendingImage: null,
    })),

  setPendingImage: (image) => set({ pendingImage: image }),
}));
