import type { NodeId } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

export function createSelectionReads() {
  return {
    async getSelection(): Promise<NodeId[]> {
      return [
        ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
      ];
    },

    async getHovered(): Promise<NodeId | null> {
      const target = useSelectionStore.getState().hoveredTarget;
      return target?.kind === 'node' ? target.nodeId : null;
    },
  };
}
