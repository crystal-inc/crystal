import {
  getSnapTarget,
  type SnapLine,
  type SnapTarget,
} from '@repo/engine/snapping';
import { createCacheScope } from '@repo/shared';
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
  private graph: ReturnType<SharedEngineContext['state']['getGraph']> | null =
    null;
  private graphVersion = -1;
  private stagingRevision: number | undefined;
  private sourcesAreCurrent: (() => boolean) | undefined;
  // Owned by this store, bounded by current guide sources; refreshed on publish,
  // revalidated on graph identity/version changes, released on clear/destroy.
  private readonly sourceSnapshots = createCacheScope();
  private readonly targets = this.sourceSnapshots.map<
    string,
    SnapTarget | null
  >();

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  /**
   * Validate published sources when the graph changes, even if the pointer
   * stays still. A gesture can also mark its published projection stale on a local edit.
   */
  update(): void {
    this.validateTargets();
  }

  private validateTargets(): void {
    if (!this.context || this.guides.length === 0) return;
    const graph = this.context.state.getGraph();
    if (this.sourcesAreCurrent?.() === false) {
      this.clearGuides();
      return;
    }
    const staging = this.context.staging;
    if (
      graph === this.graph &&
      graph.getVersion() === this.graphVersion &&
      staging?.revision === this.stagingRevision
    )
      return;
    if (
      graph !== this.graph ||
      [...this.targets].some(([id, prior]) => {
        if (staging?.isStaged(id)) return true;
        const current = getSnapTarget(graph, id);
        return (
          !prior ||
          !current ||
          prior.kind !== current.kind ||
          (['x', 'y', 'width', 'height'] as const).some(
            (key) => prior.bounds[key] !== current.bounds[key],
          )
        );
      })
    )
      this.clearGuides();
    this.graphVersion = graph.getVersion();
    this.stagingRevision = staging?.revision;
  }

  /** A gesture with projected targets can also validate its own dependencies. */
  setGuides(guides: SnapLine[], sourcesAreCurrent?: () => boolean): void {
    this.guides = guides;
    this.sourcesAreCurrent = guides.length > 0 ? sourcesAreCurrent : undefined;
    this.graph = this.context?.state.getGraph() ?? null;
    this.graphVersion = this.graph?.getVersion() ?? -1;
    this.stagingRevision = this.context?.staging?.revision;
    this.sourceSnapshots.clear();
    for (const guide of guides) {
      if (this.context?.staging?.isStaged(guide.sourceId)) {
        this.clearGuides();
        return;
      }
      if (this.targets.has(guide.sourceId)) continue;
      this.targets.set(
        guide.sourceId,
        this.graph ? getSnapTarget(this.graph, guide.sourceId) : null,
      );
    }
    this.context?.requestRender();
  }

  clearGuides(): void {
    if (this.guides.length === 0) return;
    this.guides = [];
    this.sourcesAreCurrent = undefined;
    this.sourceSnapshots.clear();
    this.context?.requestRender();
  }

  /** The current snap guides — read by `ChromeProducer` each frame. */
  getGuides(): readonly SnapLine[] {
    this.validateTargets();
    return this.guides;
  }

  destroy(): void {
    this.guides = [];
    this.sourcesAreCurrent = undefined;
    this.context = null;
    this.graph = null;
    this.sourceSnapshots.dispose();
  }
}
