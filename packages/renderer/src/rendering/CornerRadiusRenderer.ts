// packages/renderer/src/rendering/CornerRadiusRenderer.ts
import { Container, Graphics } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { screenDistanceToWorld, type Point } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import {
  CORNER_RADIUS_HANDLE_RADIUS,
  CORNER_RADIUS_HANDLE_HIT,
  CORNER_RADIUS_MIN_SIZE,
} from '../config';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';

export type CornerIndex = 0 | 1 | 2 | 3;

export interface CornerRadiusHit {
  type: 'cornerRadius';
  cornerIndex: CornerIndex;
}

interface CornerHandleInfo {
  cornerIndex: CornerIndex;
  screenX: number;
  screenY: number;
}

/** Inward diagonal directions per corner: TL, TR, BR, BL */
const INWARD_DIRS: [Point, Point, Point, Point] = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
];

/** Corner positions as fractions of (width, height): TL, TR, BR, BL */
const CORNER_FRACS: [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const MIN_HANDLE_OFFSET = 16;

export class CornerRadiusRenderer extends BaseRenderer {
  readonly name = 'cornerRadius';
  readonly container = new Container();
  private graphics!: Graphics;
  private handles: CornerHandleInfo[] = [];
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
    const cx = (world.x + width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + height / 2) * viewport.scale + viewport.y;
    const rad = (world.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const presenceOverride = this.context.presence.getLocalPresence()?.overrides.get(id);
    const cr = presenceOverride?.cornerRadius
      ?? node.components.cornerRadius?.cornerRadius
      ?? 0;
    const radii: [number, number, number, number] = Array.isArray(cr)
      ? cr
      : [cr, cr, cr, cr];
    const maxRadius = Math.min(width, height) / 2;

    for (let i = 0; i < 4; i++) {
      const r = Math.min(radii[i as CornerIndex], maxRadius);
      const offset = Math.max(r, screenDistanceToWorld(MIN_HANDLE_OFFSET, viewport));

      const cornerFrac = CORNER_FRACS[i]!;
      const inwardDir = INWARD_DIRS[i]!;
      const cornerX = (cornerFrac.x - 0.5) * width;
      const cornerY = (cornerFrac.y - 0.5) * height;
      const localX = cornerX + inwardDir.x * offset;
      const localY = cornerY + inwardDir.y * offset;

      const screenX = cx + (localX * cos - localY * sin) * viewport.scale;
      const screenY = cy + (localX * sin + localY * cos) * viewport.scale;

      this.graphics.circle(screenX, screenY, CORNER_RADIUS_HANDLE_RADIUS);
      this.graphics.fill({ color: '#ffffff' });
      this.graphics.stroke({ color: selectionColor, width: 1 });

      this.handles.push({ cornerIndex: i as CornerIndex, screenX, screenY });
    }
  }

  hitTest(screenX: number, screenY: number): CornerRadiusHit | null {
    for (const handle of this.handles) {
      const dx = screenX - handle.screenX;
      const dy = screenY - handle.screenY;
      if (dx * dx + dy * dy <= CORNER_RADIUS_HANDLE_HIT * CORNER_RADIUS_HANDLE_HIT) {
        return { type: 'cornerRadius', cornerIndex: handle.cornerIndex };
      }
    }
    return null;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
