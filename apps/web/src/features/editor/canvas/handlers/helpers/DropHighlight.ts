import { useSceneStore } from '@/store/scene';
import { useSelectionStore } from '@/store/selection';

/**
 * Tracks parentId changes for a dragged node and updates the canvas drop target highlight.
 * When the node enters a frame, the frame is highlighted. When it leaves, highlight clears.
 */
export class DropHighlight {
  private unsubscribe: (() => void) | null = null;

  start(nodeId: string): void {
    this.stop();
    this.unsubscribe = useSceneStore.subscribe((state, prevState) => {
      const curr = state.nodes.get(nodeId);
      const prev = prevState.nodes.get(nodeId);
      if (!curr || curr.parentId === prev?.parentId) return;
      const parentNode = curr.parentId ? state.nodes.get(curr.parentId) : null;
      useSelectionStore.getState().setDropTargetFrame(
        parentNode?.type === 'frame' ? curr.parentId : null,
      );
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    useSelectionStore.getState().setDropTargetFrame(null);
  }

  destroy(): void {
    this.stop();
  }
}
