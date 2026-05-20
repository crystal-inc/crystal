import { Container } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';

/**
 * Renders one screen-space horizontal text label per container node
 * (frame, section, component set) above the rotated top-left corner.
 * Constant pixel size, selection-aware color, ellipsis truncation, collision
 * avoidance. Replaces the per-shape world-space-with-inverse-scale label
 * previously attached inside FrameShape/SectionShape's container.
 */
export class ContainerLabelRenderer extends BaseRenderer {
  readonly name = 'containerLabels';
  readonly container = new Container();

  init(context: EngineContext): void {
    super.init(context);
    this.container.interactive = false;
    context.layers.ui.addChild(this.container);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return (
      dirty.nodes.size > 0 ||
      dirty.viewport ||
      dirty.selection ||
      dirty.presence
    );
  }

  update(_dirty: DirtyFlags): void {
    // Reconciliation lands in Task 5.
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
