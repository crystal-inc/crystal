import {
  getSnapTarget,
  type EqualSpacingSegment,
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
 *
 * The reads are pure: chrome encoding only projects what is published. Sources
 * are checked where they change: in `update()`, which the system pass runs
 * before chrome on every frame whose graph or overlay changed, and when canvas
 * staging changes, which can take a source off the canvas without a write. A
 * publisher's `refresh` therefore runs there, never inside an encode.
 */
/**
 * What a publisher may hand along with its guides. `sourcesAreCurrent` lets a
 * gesture whose targets come from its own projection say when that projection
 * is stale; `refresh` lets it recompute its snap (position and guides
 * together) from its last input when anything the guides were measured from
 * changes, instead of the guides being dropped until the next pointer move.
 */
export interface SnapGuidePublication {
  readonly equalSpacing?: readonly EqualSpacingSegment[];
  readonly sourcesAreCurrent?: () => boolean;
  readonly refresh?: () => void;
}

const NO_EQUAL_SPACING: readonly EqualSpacingSegment[] = [];

/**
 * Equal gaps come in pairs, one per side of an axis: a pair whose either
 * neighbour moved no longer measures two equal gaps, so both marks go.
 * The same array comes back when no mark measured a moved neighbour.
 */
function withoutMovedPairs(
  segments: readonly EqualSpacingSegment[] | undefined,
  moved: ReadonlySet<string>,
): readonly EqualSpacingSegment[] | undefined {
  if (!segments?.some((segment) => moved.has(segment.targetId)))
    return segments;
  const axisOf = (segment: EqualSpacingSegment) =>
    segment.y1 === segment.y2 ? 'x' : 'y';
  const brokenAxes = new Set(
    segments.filter((s) => moved.has(s.targetId)).map(axisOf),
  );
  return segments.filter((segment) => !brokenAxes.has(axisOf(segment)));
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
  /** Held while something is published: staging can retire a source. */
  private stopWatchingStaging: (() => void) | null = null;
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

  private get empty(): boolean {
    return this.guides.length === 0 && !this.publication.equalSpacing?.length;
  }

  private validateTargets(): void {
    if (!this.context || this.empty || this.refreshing) return;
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
    // Keep what still holds, by identity when nothing it measured moved.
    if (this.guides.some((guide) => changed.has(guide.sourceId)))
      this.guides = this.guides.filter((guide) => !changed.has(guide.sourceId));
    const equalSpacing = withoutMovedPairs(
      this.publication.equalSpacing,
      changed,
    );
    if (equalSpacing !== this.publication.equalSpacing)
      this.publication = { ...this.publication, equalSpacing };
    if (this.empty) {
      this.publication = {};
      this.unwatchStaging();
    }
    for (const id of changed) this.targets.delete(id);
    this.graphVersion = graph.getVersion();
    this.stagingRevision = staging?.revision;
    this.context.requestRender();
  }

  /** A gesture with projected targets can also validate its own dependencies. */
  setGuides(guides: SnapLine[], publication: SnapGuidePublication = {}): void {
    this.guides = guides;
    this.publication = publication;
    if (this.empty) this.publication = {};
    this.graph = this.context?.state.getGraph() ?? null;
    this.graphVersion = this.graph?.getVersion() ?? -1;
    this.stagingRevision = this.context?.staging?.revision;
    this.sourceSnapshots.clear();
    for (const guide of guides) if (!this.captureSource(guide.sourceId)) return;
    for (const gap of publication.equalSpacing ?? [])
      if (!this.captureSource(gap.targetId)) return;
    if (this.empty) this.unwatchStaging();
    else this.watchStaging();
    this.context?.requestRender();
  }

  private watchStaging(): void {
    if (this.stopWatchingStaging) return;
    this.stopWatchingStaging =
      this.context?.staging?.subscribeStaging?.(() => this.validateTargets()) ??
      null;
  }

  private unwatchStaging(): void {
    this.stopWatchingStaging?.();
    this.stopWatchingStaging = null;
  }

  private captureSource(id: string): boolean {
    if (this.context?.staging?.isStaged(id)) {
      this.clearGuides();
      return false;
    }
    if (!this.targets.has(id))
      this.targets.set(id, this.graph ? getSnapTarget(this.graph, id) : null);
    return true;
  }

  /** The current equal-gap marks: read by `ChromeProducer` each frame. */
  getEqualSpacing(): readonly EqualSpacingSegment[] {
    return this.publication.equalSpacing ?? NO_EQUAL_SPACING;
  }

  clearGuides(): void {
    if (this.empty) return;
    this.guides = [];
    this.publication = {};
    this.sourceSnapshots.clear();
    this.unwatchStaging();
    this.context?.requestRender();
  }

  /** The current snap guides: read by `ChromeProducer` each frame. */
  getGuides(): readonly SnapLine[] {
    return this.guides;
  }

  destroy(): void {
    this.unwatchStaging();
    this.guides = [];
    this.publication = {};
    this.context = null;
    this.graph = null;
    this.sourceSnapshots.dispose();
  }
}
