// packages/renderer/src/core/EngineLayer.ts
import type {
  EnginePlugin,
  SharedEngineContext,
  Disposable,
} from './EnginePlugin';

/**
 * `Ctx` defaults to the render-agnostic {@link SharedEngineContext}: the systems
 * + interactions layers init against it, so the SAME layer drives the engine
 * regardless of the concrete renderer behind it.
 */
export abstract class EngineLayer<
  Ctx extends SharedEngineContext = SharedEngineContext,
> implements Disposable {
  protected plugins: EnginePlugin[] = [];

  register(plugin: EnginePlugin): void {
    this.plugins.push(plugin);
  }

  /** Read-only view of registered plugins, e.g. for cross-layer name lookup. */
  getPlugins(): readonly EnginePlugin[] {
    return this.plugins;
  }

  initAll(context: Ctx): void {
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
