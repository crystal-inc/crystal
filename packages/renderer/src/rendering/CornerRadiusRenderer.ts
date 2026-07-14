// packages/renderer/src/rendering/CornerRadiusRenderer.ts
import { Container, Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { hasComponent } from '@repo/engine/nodes';
import { CORNER_RADIUS_HANDLE_RADIUS, CORNER_RADIUS_MIN_SIZE } from '../config';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import {
  cornerHandleScreenPositions,
  hitTestCornerHandles,
  type CornerHandleScreenInfo,
  type CornerIndex,
  type CornerRadiusHit,
} from '../interactions/helpers/chromeHitTest';
import { toVisualCornerOrder } from '../interactions/helpers/selectionHitGeometry';

// Re-export the corner-radius hit types from their new home so existing callers
// (e.g. CornerRadiusInteraction) keep importing them from here — the offset +
// hit-test math itself now lives in `interactions/helpers/chromeHitTest.ts`,
// shared with the render-core chrome pass's collect step.
export type { CornerIndex, CornerRadiusHit };

export class CornerRadiusRenderer extends BaseRenderer {
  readonly name = 'cornerRadius';
  readonly container = new Container();
  private graphics!: Graphics;
  private handles: CornerHandleScreenInfo[] = [];
  private transformActive = false;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
    this.container.interactive = false;
    context.layers.ui.addChild(this.container);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.selection || dirty.viewport || dirty.nodes.size > 0 || dirty.background || dirty.presence;
  }

  update(_dirty: DirtyFlags): void {
    this.draw();
  }

  setTransformActive(active: boolean): void {
    this.transformActive = active;
    this.draw();
  }

  private draw(): void {
    this.graphics.clear();
    this.handles = [];

    if (this.transformActive) return;

    const { selectedIds } = this.context.state.getSelection();
    if (selectedIds.size !== 1) return;

    const graph = this.context.state.getGraph();
    const id = selectedIds.values().next().value!;
    const node = graph.getNode(id);
    if (!node || !hasComponent(node, 'cornerRadius')) return;

    const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
    const { width, height } = size;
    const viewport = this.context.state.getViewport();
    const { selectionColor } = this.context.state.getTheme();
    const screenW = width * viewport.scale;
    const screenH = height * viewport.scale;
    if (screenW < CORNER_RADIUS_MIN_SIZE || screenH < CORNER_RADIUS_MIN_SIZE) return;

    const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, id);

    const presenceOverride = this.context.presence.getLocalPresence()?.overrides.get(id);
    const cr = presenceOverride?.cornerRadius?.cornerRadius
      ?? node.components.cornerRadius?.cornerRadius
      ?? 0;
    const stored: [number, number, number, number] = Array.isArray(cr)
      ? cr
      : [cr, cr, cr, cr];

    // Handle i sits at box-corner i; for a flipped node the radius PAINTED there is
    // the stored radius at `visualToStoredCorner(i)`, so the inset hugs the rounded
    // corner. Remap stored → visual order before placement (identity when unflipped).
    const radii = toVisualCornerOrder(stored, node.components.transform.flipHorizontal ?? false);

    // Single source of truth for the inset offset + screen placement, shared with
    // the render-core chrome pass's hit-test (`chromeHitTest.ts`).
    this.handles = cornerHandleScreenPositions({
      x: world.x,
      y: world.y,
      width,
      height,
      rotation: world.rotation,
      radii,
      viewport,
    });

    for (const handle of this.handles) {
      this.graphics.circle(handle.screenX, handle.screenY, CORNER_RADIUS_HANDLE_RADIUS);
      this.graphics.fill({ color: '#ffffff' });
      this.graphics.stroke({ color: selectionColor, width: 1 });
    }
  }

  hitTest(screenX: number, screenY: number): CornerRadiusHit | null {
    return hitTestCornerHandles(screenX, screenY, this.handles);
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
