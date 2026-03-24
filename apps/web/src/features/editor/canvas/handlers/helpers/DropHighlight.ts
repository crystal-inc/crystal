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
    let prevParentId: string | null | undefined;
    const graph = useSceneStore.getState().graph;
    const initNode = graph.getNode(nodeId);
    prevParentId = initNode?.parentId;

    this.unsubscribe = useSceneStore.subscribe((state) => {
      const curr = state.graph.getNode(nodeId);
      if (!curr || curr.parentId === prevParentId) return;
      prevParentId = curr.parentId;
      const parentNode = curr.parentId ? state.graph.getNode(curr.parentId) : null;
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
