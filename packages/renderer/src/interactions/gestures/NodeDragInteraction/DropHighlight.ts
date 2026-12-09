import { getParentingConfig } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../../core/EnginePlugin';

/**
 * Thin wrapper around `state.setDropTargetFrame` that filters out targets
 * which aren't regular frames (e.g. ComponentSet containers). Used by
 * NodeDragInteraction to reflect the pending drop target during a drag —
 * the gesture owns the state machine, this just renders its output.
 */
export class DropHighlight {
  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  set(frameId: string | null): void {
    if (frameId === null) {
      this.context.state.setDropTargetFrame(null);
      return;
    }
    const node = this.context.state.getGraph().getNode(frameId);
    this.context.state.setDropTargetFrame(
      node && getParentingConfig(node).acceptsChildren ? frameId : null,
    );
  }

  destroy(): void {
    this.context.state.setDropTargetFrame(null);
  }
}
