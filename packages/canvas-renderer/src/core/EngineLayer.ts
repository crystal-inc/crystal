// packages/canvas-renderer/src/core/EngineLayer.ts
import type { EnginePlugin, EngineContext, Disposable } from './EnginePlugin';

export abstract class EngineLayer implements Disposable {
  protected plugins: EnginePlugin[] = [];

  register(plugin: EnginePlugin): void {
    this.plugins.push(plugin);
  }

  initAll(context: EngineContext): void {
    for (const plugin of this.plugins) {
      plugin.init(context);
    }
  }

  destroy(): void {
    for (let i = this.plugins.length - 1; i >= 0; i--) {
      this.plugins[i]!.destroy();
    }
    this.plugins = [];
  }
}
