import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from '../systems/SystemLayer';

/**
 * Backend-neutral holder for the live snap guides, registered under the `'snap'`
 * plugin name in the forked render-core engine. It exposes the SAME surface the
 * gestures already call — `setGuides` / `clearGuides` / `getGuides` — so the snap
 * math (`DragSnapHelper`, `TransformInteraction`) keeps pushing guides through
 * `getPlugin('snap')?.setGuides(...)` verbatim, and `ChromeProducer` reads them
 * back via `getGuides()` to feed the chrome channel.
 *
 * Under the PixiJS engine the `'snap'` plugin is `SnapRenderer`, which both DRAWS
 * the guides and exposes `getGuides()`. The fork has no PixiJS rendering layer, so
 * without this store `getPlugin('snap')` resolves to `undefined` and every snap
 * guide is silently dropped (the snap LOGIC still runs — only the visual lines
 * are absent). This is the render-agnostic counterpart: pure state, no draw.
 *
 * It triggers `requestRender()` on each mutation so the chrome re-encodes the same
 * frame the guide changes — matching `SnapRenderer`'s own `setGuides` behavior.
 */
export class SnapGuideStore implements EngineSystem {
  readonly name = 'snap';
  private guides: SnapLine[] = [];
  private context: SharedEngineContext | null = null;

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  /**
   * No per-frame work — guides are pushed imperatively by the snap math via
   * `setGuides` / `clearGuides`. Registered in the systems layer purely so the
   * engine's plugin map resolves `getPlugin('snap')` to this store.
   */
  update(): void {}

  setGuides(guides: SnapLine[]): void {
    this.guides = guides;
    this.context?.requestRender();
  }

  clearGuides(): void {
    if (this.guides.length === 0) return;
    this.guides = [];
    this.context?.requestRender();
  }

  /** The current snap guides — read by `ChromeProducer` each frame. */
  getGuides(): readonly SnapLine[] {
    return this.guides;
  }

  destroy(): void {
    this.guides = [];
    this.context = null;
  }
}
