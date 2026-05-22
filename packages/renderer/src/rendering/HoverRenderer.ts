// packages/renderer/src/rendering/HoverRenderer.ts
import { Container, Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { SceneGraphLike } from '@repo/engine/scene';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import { HOVER_OUTLINE_ALPHA, HOVER_OUTLINE_WIDTH } from '../config';
import type { Point } from '@repo/engine/geometry';

/**
 * Draws an outline around the hovered node. Mirrors
 * `SelectionRenderer.drawSingleSelection` geometry so the two visuals align
 * pixel-for-pixel when hover transitions to selection. Container labels are
 * tinted independently by `ContainerLabelRenderer` which reads `hoveredId`
 * directly.
 *
 * Skip-render conditions:
 *   - `hoveredId === null`
 *   - hovered node is already in `selectedIds` (selection outline wins)
 *   - `activeTool.activeTool !== 'move'` (other tools have their own preview UX)
 */
export class HoverRenderer extends BaseRenderer {
  readonly name = 'hover';
  readonly container = new Container();
  private graphics!: Graphics;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.container.interactive = false;
    this.container.addChild(this.graphics);
    context.layers.ui.addChild(this.container);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    if (dirty.selection || dirty.viewport || dirty.presence) return true;
    const id = this.context.state.getSelection().hoveredId;
    return id !== null && (dirty.nodes.has(id) || dirty.nodes.has('__all__'));
  }

  update(_dirty: DirtyFlags): void {
    this.graphics.clear();

    const { hoveredId, selectedIds } = this.context.state.getSelection();
    const tool = this.context.state.getActiveTool();
    if (
      hoveredId === null
      || selectedIds.has(hoveredId)
      || tool.activeTool !== 'move'
    ) {
      return;
    }

    const graph = this.context.state.getGraph();
    const node = graph.getNode(hoveredId);
    if (!node) return;

    this.drawOutline(graph, hoveredId);
  }

  private drawOutline(graph: SceneGraphLike, id: string): void {
    const node = graph.getNode(id);
    if (!node) return;

    const viewport = this.context.state.getViewport();
    const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
    const world = getEffectiveWorldTransform(
      graph, this.context.worldTransformCache, this.context.presence, id,
    );
    const { width, height } = size;
    const cx = (world.x + width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + height / 2) * viewport.scale + viewport.y;
    const w = width * viewport.scale;
    const h = height * viewport.scale;
    const rad = (world.rotation * Math.PI) / 180;

    const corners = this.getRotatedCorners(cx, cy, w, h, rad);
    this.graphics.moveTo(corners[0]!.x, corners[0]!.y);
    for (let i = 1; i < 4; i++) {
      this.graphics.lineTo(corners[i]!.x, corners[i]!.y);
    }
    this.graphics.closePath();
    this.graphics.stroke({
      color: this.context.state.getTheme().selectionColor,
      width: HOVER_OUTLINE_WIDTH,
      alpha: HOVER_OUTLINE_ALPHA,
      alignment: 0.5,
    });
  }

  private getRotatedCorners(cx: number, cy: number, w: number, h: number, rad: number): Point[] {
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = w / 2;
    const hh = h / 2;
    return [
      { x: cx + (-hw) * cos - (-hh) * sin, y: cy + (-hw) * sin + (-hh) * cos },
      { x: cx + hw * cos - (-hh) * sin, y: cy + hw * sin + (-hh) * cos },
      { x: cx + hw * cos - hh * sin, y: cy + hw * sin + hh * cos },
      { x: cx + (-hw) * cos - hh * sin, y: cy + (-hw) * sin + hh * cos },
    ];
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
