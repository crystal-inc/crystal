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
 * gestures already call, `setGuides` / `clearGuides` / `getGuides`, so the snap
 * math (`DragSnapHelper`, `TransformInteraction`) keeps pushing guides through
 * `getPlugin('snap')?.setGuides(...)` verbatim, and `ChromeProducer` reads them
 * back via `getGuides()` to feed the chrome channel.
 *
 * This store is pure state with no draw responsibility. It triggers
 * `requestRender()` on each mutation so chrome re-encodes in the same frame.
 */
/**
 * What a publisher may hand along with its guides. `sourcesAreCurrent` lets a
 * gesture whose targets come from its own projection say when that projection
 * is stale; `refresh` lets it recompute its snap (position and guides
 * together) from its last input when anything the guides were measured from
 * changes, instead of the guides being dropped until the next pointer move.
 */
export interface SnapGuidePublication {
  readonly sourcesAreCurrent?: () => boolean;
  readonly refresh?: () => void;
}

export class SnapGuideStore implements EngineSystem {
  readonly name = 'snap';
  private guides: SnapLine[] = [];
  private context: SharedEngineContext | null = null;
  private graph: ReturnType<SharedEngineContext['state']['getGraph']> | null =
    null;
  private graphVersion = -1;
  private stagingRevision: number | undefined;
  private publication: SnapGuidePublication = {};
  private refreshing = false;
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
    if (!this.context || this.guides.length === 0 || this.refreshing) return;
    const graph = this.context.state.getGraph();
    const staging = this.context.staging;
    const projectionStale = this.publication.sourcesAreCurrent?.() === false;
    if (
      !projectionStale &&
      graph === this.graph &&
      graph.getVersion() === this.graphVersion &&
      staging?.revision === this.stagingRevision
    )
      return;
    // Another document: nothing published belongs to it.
    if (graph !== this.graph) {
      this.clearGuides();
      return;
    }
    const changed = new Set<string>();
    for (const [id, prior] of this.targets) {
      const current = staging?.isStaged(id) ? null : getSnapTarget(graph, id);
      if (
        !prior ||
        !current ||
        prior.kind !== current.kind ||
        (['x', 'y', 'width', 'height'] as const).some(
          (key) => prior.bounds[key] !== current.bounds[key],
        )
      )
        changed.add(id);
    }
    if (!projectionStale && changed.size === 0) {
      // Nothing a guide was measured from moved: an unrelated edit.
      this.graphVersion = graph.getVersion();
      this.stagingRevision = staging?.revision;
      return;
    }
    const refresh = this.publication.refresh;
    if (refresh) {
      // The owner snaps again from its last input: the position and the
      // guides it publishes stay one decision.
      this.refreshing = true;
      try {
        refresh();
      } finally {
        this.refreshing = false;
      }
      // A refresh that published nothing new leaves no guide it cannot vouch for.
      if (
        this.graph !== graph ||
        this.graphVersion !== graph.getVersion() ||
        this.publication.sourcesAreCurrent?.() === false
      )
        this.clearGuides();
      return;
    }
    // No owner to ask: keep the guides whose sources did not move.
    if (projectionStale) {
      this.clearGuides();
      return;
    }
    this.guides = this.guides.filter((guide) => !changed.has(guide.sourceId));
    if (this.guides.length === 0) this.publication = {};
    for (const id of changed) this.targets.delete(id);
    this.graphVersion = graph.getVersion();
    this.stagingRevision = staging?.revision;
    this.context.requestRender();
  }

  /** A gesture with projected targets can also validate its own dependencies. */
  setGuides(guides: SnapLine[], publication: SnapGuidePublication = {}): void {
    this.guides = guides;
    this.publication = guides.length > 0 ? publication : {};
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
    this.publication = {};
    this.sourceSnapshots.clear();
    this.context?.requestRender();
  }

  /** The current snap guides: read by `ChromeProducer` each frame. */
  getGuides(): readonly SnapLine[] {
    this.validateTargets();
    return this.guides;
  }

  destroy(): void {
    this.guides = [];
    this.publication = {};
    this.context = null;
    this.graph = null;
    this.sourceSnapshots.dispose();
  }
}
