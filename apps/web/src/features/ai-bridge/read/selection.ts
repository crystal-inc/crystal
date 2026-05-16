import type { NodeId } from '@repo/ai/bridge';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

export function createSelectionReads() {
  return {
    async getSelection(): Promise<NodeId[]> {
      return [...useSelectionStore.getState().selectedIds];
    },

    async getHovered(): Promise<NodeId | null> {
      return useSelectionStore.getState().hoveredId;
    },
  };
}
