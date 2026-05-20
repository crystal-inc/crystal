import { Container, Text, TextStyle } from 'pixi.js';
import { getDisplayConfig } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_COLOR_DARK,
  CONTAINER_LABEL_GAP_PX,
  CONTAINER_LABEL_HOVER_ALPHA,
  CONTAINER_LABEL_MIN_WIDTH_PX,
} from '../config';
import { computeContainerLabelLayout, eligibleForLabel, truncateToWidth } from './helpers/containerLabelLayout';
import { getEffectiveWorldTransform, getEffectiveLocalSize } from '../core/effectiveTransform';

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
    const viewport = this.context.state.getViewport();
    const { selectedIds, hoveredId } = this.context.state.getSelection();
    const { selectionColor, theme } = this.context.state.getTheme();
    const defaultColor = theme === 'dark' ? CONTAINER_LABEL_COLOR_DARK : CONTAINER_LABEL_COLOR_LIGHT;

    const seen = new Set<string>();
    for (const [id, node] of nodes) {
      if (!eligibleForLabel(node, graph)) continue;
      seen.add(id);

      let text = this.pool.get(id);
      if (!text) {
        text = new Text({
          text: node.name,
          style: new TextStyle({
            fontSize: getDisplayConfig(node).containerLabelFontSizePx,
            fill: defaultColor,
            fontFamily: 'Inter, sans-serif',
          }),
        });
        text.anchor.set(0, 1);
        this.pool.set(id, text);
        this.container.addChild(text);
      }
      const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, id);
      const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
      const layout = computeContainerLabelLayout(
        world.x, world.y, size.width, size.height, world.rotation,
        viewport, CONTAINER_LABEL_GAP_PX,
      );
      text.x = layout.x;
      text.y = layout.y;

      if (layout.maxWidth < CONTAINER_LABEL_MIN_WIDTH_PX) {
        text.visible = false;
        continue;
      }
      text.visible = true;

      text.text = node.name;
      if (text.width > layout.maxWidth) {
        text.text = truncateToWidth(node.name, layout.maxWidth, (s) => {
          text!.text = s;
          return text!.width;
        });
      }

      const isSelected = selectedIds.has(id);
      const isHovered = hoveredId === id;
      const fill = isSelected || isHovered ? selectionColor : defaultColor;
      text.alpha = !isSelected && isHovered ? CONTAINER_LABEL_HOVER_ALPHA : 1;

      const fontSize = getDisplayConfig(node).containerLabelFontSizePx;
      const currentStyle = text.style as TextStyle;
      if (currentStyle.fill !== fill || currentStyle.fontSize !== fontSize) {
        text.style = new TextStyle({ fontSize, fill, fontFamily: 'Inter, sans-serif' });
      }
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
