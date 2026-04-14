import type { EngineContext } from '../../../core/EnginePlugin';

/**
 * Tracks parentId changes for a dragged node and updates the canvas drop target highlight.
 * When the node enters a frame, the frame is highlighted. When it leaves, highlight clears.
 */
export class DropHighlight {
  private unsubscribe: (() => void) | null = null;
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  start(nodeId: string): void {
    this.stop();
    let prevParentId: string | null | undefined;
    const graph = this.context.state.getGraph();
    const initNode = graph.getNode(nodeId);
    prevParentId = initNode?.parentId;

    this.unsubscribe = this.context.state.subscribe(() => {
      const currentGraph = this.context.state.getGraph();
      const curr = currentGraph.getNode(nodeId);
      if (!curr || curr.parentId === prevParentId) return;
      prevParentId = curr.parentId;
      const parentNode = curr.parentId ? currentGraph.getNode(curr.parentId) : null;
      this.context.state.setDropTargetFrame(
        parentNode?.type === 'frame' ? curr.parentId : null,
      );
    });
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.context.state.setDropTargetFrame(null);
  }

  destroy(): void {
    this.stop();
  }
}
