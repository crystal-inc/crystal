import type { ToolState } from '@repo/ai/bridge';
import { useToolStore } from '@/features/editor/core/stores/tools';

export function createToolReads() {
  return {
    async getActiveTool(): Promise<ToolState> {
      const state = useToolStore.getState();
      const activeTool = state.activeTool;
      const activeSubTool = state.activeSubTools[activeTool] ?? null;
      return { activeTool, activeSubTool };
    },
  };
}
