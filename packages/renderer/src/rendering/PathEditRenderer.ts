import { Graphics } from 'pixi.js';
import { hasComponent } from '@repo/engine/nodes';
import type { DirtyFlags } from '../types';
import type { EngineContext } from '../core/EnginePlugin';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';
import { pathEditVerticesWorld } from './helpers/pathEditGeometry';
import { BaseRenderer } from './RenderingLayer';

const VERTEX_SIZE = 6;
const HANDLE_RADIUS = 3;
const VERTEX_COLOR = 0x0d99ff;

export class PathEditRenderer extends BaseRenderer {
  readonly name = 'path-edit';
  private graphics!: Graphics;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.nodes.size > 0 || dirty.selection || dirty.viewport || dirty.editing;
  }

  update(_dirty: DirtyFlags): void {
    this.graphics.clear();

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const graph = this.context.state.getGraph();
    const node = graph.getNode(pathId);
    if (!node || !hasComponent(node, 'path')) return;

    const viewport = this.context.state.getViewport();

    // Compute each vertex's WORLD position through the node's EFFECTIVE world
    // transform (presence-aware world origin + rotation; ancestor offset folded
    // in by getEffectiveWorldTransform) + size for the rotation pivot. This is
    // the single shared mapper the engine-drawn chrome pass also uses
    // (collectPathEditChrome), so the live overlay and the chrome pass can't
    // drift. Fixes the old bug: the overlay ignored node rotation, ancestor
    // offset, and presence (a live drag of the path node).
    const world = getEffectiveWorldTransform(
      graph,
      this.context.worldTransformCache,
      this.context.presence,
      pathId,
    );
    const size = getEffectiveLocalSize(graph, this.context.presence, pathId) ?? node.components.transform;

    const verts = pathEditVerticesWorld(node.components.path, {
      originX: world.x,
      originY: world.y,
      rotationDeg: world.rotation,
      width: size.width,
      height: size.height,
    });

    const toScreen = (wx: number, wy: number): [number, number] => [
      wx * viewport.scale + viewport.x,
      wy * viewport.scale + viewport.y,
    ];

    for (const v of verts) {
      const [sx, sy] = toScreen(v.anchor.x, v.anchor.y);

      // Draw handle lines and circles for each present bezier control handle.
      for (const handle of [v.handleIn, v.handleOut]) {
        if (!handle) continue;
        const [hx, hy] = toScreen(handle.x, handle.y);
        this.graphics.moveTo(sx, sy);
        this.graphics.lineTo(hx, hy);
        this.graphics.stroke({ color: VERTEX_COLOR, width: 1 });
        this.graphics.circle(hx, hy, HANDLE_RADIUS);
        this.graphics.fill({ color: 0xffffff });
        this.graphics.stroke({ color: VERTEX_COLOR, width: 1 });
      }

      // Draw vertex anchor square.
      const half = VERTEX_SIZE / 2;
      this.graphics.rect(sx - half, sy - half, VERTEX_SIZE, VERTEX_SIZE);
      this.graphics.fill({ color: 0xffffff });
      this.graphics.stroke({ color: VERTEX_COLOR, width: 1.5 });
    }
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
