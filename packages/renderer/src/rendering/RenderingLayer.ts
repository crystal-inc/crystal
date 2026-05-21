// packages/renderer/src/rendering/RenderingLayer.ts
import type { EnginePlugin, EngineContext } from '../core/EnginePlugin';
import { EngineLayer } from '../core/EngineLayer';
import type { DirtyFlags } from '../types';

export abstract class BaseRenderer implements EnginePlugin {
  abstract readonly name: string;
  protected context!: EngineContext;

  init(context: EngineContext): void {
    this.context = context;
  }

  abstract shouldUpdate(dirty: DirtyFlags): boolean;
  abstract update(dirty: DirtyFlags): void;
  abstract destroy(): void;
}

export class RenderingLayer extends EngineLayer {
  render(dirty: DirtyFlags): void {
    for (const plugin of this.plugins) {
      const renderer = plugin as BaseRenderer;
      if (renderer.shouldUpdate(dirty)) {
        renderer.update(dirty);
      }
    }
  }

  /** Forward a per-frame tick to any renderer that opted into the hook. */
  tick(deltaMs: number): void {
    for (const plugin of this.plugins) {
      plugin.tick?.(deltaMs);
    }
  }
}
