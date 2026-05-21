// packages/renderer/src/rendering/HoverRenderer.ts
import { Container, Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import type { NodeSyncRenderer } from './NodeSyncRenderer';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import { HOVER_OUTLINE_ALPHA, HOVER_OUTLINE_WIDTH } from '../config';
import type { Point } from '@repo/engine/geometry';

/**
 * Draws a dimmed outline around the hovered node. Mirrors
 * `SelectionRenderer.drawSingleSelection` geometry so the two visuals align
 * pixel-for-pixel when hover transitions to selection.
 *
 * Skip-render conditions (all clear the previous label tint as a side effect):
 *   - `hoveredId === null`
 *   - hovered node is already in `selectedIds` (selection outline wins)
 *   - `activeTool.activeTool !== 'move'` (other tools have their own preview UX)
 *
 * Also tints the container label of the hovered frame/section via
 * `NodeSyncRenderer.getShape(id).setLabelHovered(true)`, and untints the
 * previously-hovered shape when hover moves elsewhere or clears.
 */
export class HoverRenderer extends BaseRenderer {
  readonly name = 'hover';
  readonly container = new Container();
  private graphics!: Graphics;
  private prevLabelTintedId: string | null = null;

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
    const skip =
      hoveredId === null
      || selectedIds.has(hoveredId)
      || tool.activeTool !== 'move';

    if (skip) {
      this.untintPrevLabel();
      return;
    }

    const graph = this.context.state.getGraph();
    const node = graph.getNode(hoveredId);
    if (!node) {
      this.untintPrevLabel();
      return;
    }

    this.drawOutline(graph, hoveredId);
    this.tintLabel(hoveredId);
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

  private tintLabel(id: string): void {
    if (this.prevLabelTintedId === id) return;
    this.untintPrevLabel();

    const graph = this.context.state.getGraph();
    const node = graph.getNode(id);
    if (!node) return;
    if (node.type !== 'frame' && node.type !== 'section') return;
    if (hasComponent(node, 'componentSet')) return;

    const nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync');
    nodeSync?.getShape(id)?.setLabelHovered(true);
    this.prevLabelTintedId = id;
  }

  private untintPrevLabel(): void {
    if (!this.prevLabelTintedId) return;
    const nodeSync = this.context.getPlugin<NodeSyncRenderer>('nodeSync');
    nodeSync?.getShape(this.prevLabelTintedId)?.setLabelHovered(false);
    this.prevLabelTintedId = null;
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
    this.untintPrevLabel();
    this.container.destroy({ children: true });
  }
}
