import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { EngineSystem } from '../../systems/SystemLayer';

/**
 * Holder for the live snap guides, registered under the `'snap'` plugin name. It
 * exposes the same surface the
 * gestures already call — `setGuides` / `clearGuides` / `getGuides` — so the snap
 * math (`DragSnapHelper`, `TransformInteraction`) keeps pushing guides through
 * `getPlugin('snap')?.setGuides(...)` verbatim, and `ChromeProducer` reads them
 * back via `getGuides()` to feed the chrome channel.
 *
 * This store is pure state with no draw responsibility. It triggers
 * `requestRender()` on each mutation so chrome re-encodes in the same frame.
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
