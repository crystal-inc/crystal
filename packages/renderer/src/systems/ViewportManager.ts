// packages/renderer/src/systems/ViewportManager.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';

/**
 * Backend sink the viewport pushes into: the render-core path pushes the camera
 * into the Rust core via `set_viewport`. Injecting the sink keeps the viewport
 * system decoupled from the concrete renderer.
 */
export type ViewportSink = (x: number, y: number, scale: number) => void;

export class ViewportManager implements EngineSystem {
  readonly name = 'viewportManager';
  private context!: SharedEngineContext;
  private readonly sink: ViewportSink;

  /**
   * @param sink render-core viewport sink (the host passes `engine.viewportSink`,
   *   which closes over the canvas size + dpr and forwards the camera triple).
   */
  constructor(sink: ViewportSink) {
    this.sink = sink;
  }

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(): void {
    const { x, y, scale } = this.context.state.getViewport();
    // Push the camera into the Rust core. The host's drive loop calls
    // `set_viewport` with the full (x, y, scale, w, h, dpr); this sink closes
    // over the canvas size + dpr and forwards the camera triple.
    this.sink(x, y, scale);
  }

  destroy(): void {}
}
