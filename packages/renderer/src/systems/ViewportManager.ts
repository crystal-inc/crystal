// packages/renderer/src/systems/ViewportManager.ts
import type { Container } from 'pixi.js';
import type { EngineContext, SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

/**
 * Backend sink the viewport pushes into. The PixiJS path mutates the content
 * `Container` transform; the render-core path pushes the camera into the Rust
 * core via `set_viewport`. Injecting the sink keeps the SAME system driving
 * both renderers — `null` (the default) selects the PixiJS container mutate.
 */
export type ViewportSink = (x: number, y: number, scale: number) => void;

/** Structural check: does this context carry the PixiJS display-list layers? */
function hasPixiLayers(ctx: SharedEngineContext): ctx is EngineContext {
  return (ctx as Partial<EngineContext>).layers !== undefined;
}

export class ViewportManager implements EngineSystem {
  readonly name = 'viewportManager';
  private context!: SharedEngineContext;
  private contentLayer: Container | null = null;
  private readonly sink: ViewportSink | null;

  /**
   * @param sink render-core viewport sink (the fork passes `set_viewport`). When
   *   omitted, the PixiJS container-transform path runs.
   */
  constructor(sink: ViewportSink | null = null) {
    this.sink = sink;
  }

  init(context: SharedEngineContext): void {
    this.context = context;
    // Bind the Pixi content layer only when no render-core sink is wired AND the
    // context actually carries Pixi layers. The fork passes a sink + a
    // layer-less context, so this stays null there.
    if (this.sink === null && hasPixiLayers(context)) {
      this.contentLayer = context.layers.content;
    }
  }

  update(): void {
    const { x, y, scale } = this.context.state.getViewport();
    if (this.sink) {
      // RENDER-CORE PATH: push the camera into the Rust core. The fork's drive
      // loop calls `set_viewport` with the full (x, y, scale, w, h, dpr); this
      // sink closes over the canvas size + dpr and forwards the camera triple.
      this.sink(x, y, scale);
      return;
    }
    // PIXIJS PATH: mutate the content container transform.
    this.contentLayer?.position.set(x, y);
    this.contentLayer?.scale.set(scale, scale);
  }

  destroy(): void {}
}
