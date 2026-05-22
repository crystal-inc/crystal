import type { ViewportState } from '@repo/engine/geometry';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

export function createViewportReads() {
  return {
    async getViewport(): Promise<ViewportState> {
      const { x, y, scale } = useViewportStore.getState();
      return { x, y, scale };
    },
  };
}
