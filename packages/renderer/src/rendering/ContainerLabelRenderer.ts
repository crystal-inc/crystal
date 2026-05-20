import { Container, Text, TextStyle } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { CONTAINER_LABEL_COLOR_LIGHT } from '../config';
import { eligibleForLabel } from './helpers/containerLabelLayout';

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
  private pool = new Map<string, Text>();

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
    const graph = this.context.state.getGraph();
    const nodes = graph.getAllNodes();

    const seen = new Set<string>();
    for (const [id, node] of nodes) {
      if (!eligibleForLabel(node, graph)) continue;
      seen.add(id);

      let text = this.pool.get(id);
      if (!text) {
        text = new Text({
          text: node.name,
          style: new TextStyle({
            fontSize: 11,
            fill: CONTAINER_LABEL_COLOR_LIGHT,
            fontFamily: 'Inter, sans-serif',
          }),
        });
        text.anchor.set(0, 1);
        this.pool.set(id, text);
        this.container.addChild(text);
      }
      if (text.text !== node.name) text.text = node.name;
    }

    for (const [id, text] of this.pool) {
      if (seen.has(id)) continue;
      this.container.removeChild(text);
      text.destroy();
      this.pool.delete(id);
    }
  }

  destroy(): void {
    this.pool.clear();
    this.container.destroy({ children: true });
  }
}
