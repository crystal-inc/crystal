import { Graphics } from 'pixi.js';
import type { DirtyFlags } from '../types';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';

const VERTEX_SIZE = 6;
const HANDLE_RADIUS = 3;

export class PathEditRenderer extends BaseRenderer {
  readonly name = 'path-edit';
  private graphics!: Graphics;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    context.layers.ui.addChild(this.graphics);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.nodes.size > 0 || dirty.selection;
  }

  update(_dirty: DirtyFlags): void {
    this.graphics.clear();

    const pathId = this.context.state.getEditingPathId();
    if (!pathId) return;

    const node = this.context.state.getScene().nodes.get(pathId);
    if (!node || !node.components.path) return;

    const viewport = this.context.state.getViewport();
    const pathComp = node.components.path;
    const t = node.components.transform;

    for (const subPath of pathComp.subPaths) {
      for (const v of subPath.vertices) {
        const sx = (v.x + t.x) * viewport.scale + viewport.x;
        const sy = (v.y + t.y) * viewport.scale + viewport.y;

        // Draw handle lines and circles
        if (v.handleIn) {
          const hx = (v.x + v.handleIn.x + t.x) * viewport.scale + viewport.x;
          const hy = (v.y + v.handleIn.y + t.y) * viewport.scale + viewport.y;
          this.graphics.moveTo(sx, sy);
          this.graphics.lineTo(hx, hy);
          this.graphics.stroke({ color: 0x0d99ff, width: 1 });
          this.graphics.circle(hx, hy, HANDLE_RADIUS);
          this.graphics.fill({ color: 0xffffff });
          this.graphics.stroke({ color: 0x0d99ff, width: 1 });
        }
        if (v.handleOut) {
          const hx = (v.x + v.handleOut.x + t.x) * viewport.scale + viewport.x;
          const hy = (v.y + v.handleOut.y + t.y) * viewport.scale + viewport.y;
          this.graphics.moveTo(sx, sy);
          this.graphics.lineTo(hx, hy);
          this.graphics.stroke({ color: 0x0d99ff, width: 1 });
          this.graphics.circle(hx, hy, HANDLE_RADIUS);
          this.graphics.fill({ color: 0xffffff });
          this.graphics.stroke({ color: 0x0d99ff, width: 1 });
        }

        // Draw vertex square
        const half = VERTEX_SIZE / 2;
        this.graphics.rect(sx - half, sy - half, VERTEX_SIZE, VERTEX_SIZE);
        this.graphics.fill({ color: 0xffffff });
        this.graphics.stroke({ color: 0x0d99ff, width: 1.5 });
      }
    }
  }

  destroy(): void {
    this.graphics.destroy();
  }
}
