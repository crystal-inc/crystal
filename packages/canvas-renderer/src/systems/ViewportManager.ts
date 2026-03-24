// packages/canvas-renderer/src/systems/ViewportManager.ts
import type { Container } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

export class ViewportManager implements EngineSystem {
  readonly name = 'viewportManager';
  private context!: EngineContext;
  private contentLayer!: Container;

  init(context: EngineContext): void {
    this.context = context;
    this.contentLayer = context.layers.content;
  }

  update(): void {
    const { x, y, scale } = this.context.state.getViewport();
    this.contentLayer.position.set(x, y);
    this.contentLayer.scale.set(scale, scale);
  }

  destroy(): void {}
}
