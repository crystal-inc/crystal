import { create } from 'zustand';
import type { ToolId } from '@/types/tools';

interface ToolState {
  activeTool: ToolId;
  activeSubTools: Record<string, string>;
  setTool: (tool: ToolId) => void;
  setSubTool: (tool: ToolId, subTool: string) => void;
}

export const useToolStore = create<ToolState>((set) => ({
  activeTool: 'move',
  activeSubTools: {
    move: 'move',
    frame: 'frame',
    shapes: 'rectangle',
  },

  setTool: (tool) => set({ activeTool: tool }),

  setSubTool: (tool, subTool) =>
    set((state) => ({
      activeTool: tool,
      activeSubTools: { ...state.activeSubTools, [tool]: subTool },
    })),
}));
