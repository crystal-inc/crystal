import { withStagedRoots } from '../../../core/arrivalStaging/snapExclusions';
import { createCacheScope, measureDevWork } from '@repo/shared';
import {
  getSnapTargets,
  getSnapTarget,
  getObjectSnapThreshold,
  SnapTargetIndex,
  type SnapConstraints,
  type SnapLine,
} from '@repo/engine/snapping';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { SnapGuideStore } from '../../../render-core/chrome/SnapGuideStore';
import type { AutoLayoutDepartureProjection } from './AutoLayoutDeparture';

/**
 * Computes snap for dragged nodes (single or multi-selection).
 * Returns the snap-corrected delta to apply to the primary node's target position.
 */
export class DragSnapHelper {
  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /**
   * `anchorIds` must be committed nodes (ghosts have no siblings in `graph`);
   * a Duplicate passes an empty `excludeIds` so copies can snap to their sources.
   */
  prepare(
    anchorIds: readonly string[],
    graph: SceneGraphLike,
    excludeIds: readonly string[] = anchorIds,
  ): DragSnapSession {
    return new DragSnapSession(this.context, anchorIds, graph, excludeIds);
  }

  clearGuides(): void {
    this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
  }
}

/** Gesture-owned derived snap index; the shared scope releases it at every exit. */
export class DragSnapSession {
  private readonly context: SharedEngineContext;
  private readonly anchorIds: readonly string[];
  private readonly excludeIds: readonly string[];
  private readonly scope = createCacheScope();
  // Capacity: one index bounded by the prepared graph's snap candidates.
  // Graph identity/revision and the settled departure invalidate it.
  private readonly prepared = this.scope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly stagingRevision: number | undefined;
    readonly departure: AutoLayoutDepartureProjection | null;
    readonly index: SnapTargetIndex;
  } | null>(null);

  constructor(
    context: SharedEngineContext,
    anchorIds: readonly string[],
    graph: SceneGraphLike,
    excludeIds: readonly string[],
  ) {
    this.context = context;
    this.anchorIds = [...anchorIds];
    this.excludeIds = [...excludeIds];
    this.rebuild(graph);
  }

  /**
   * Compute snap correction for the given moving bounds.
   * Guide publication belongs to the drag session, after it resolves the drop.
   */
  computeSnap(
    movingBounds: { x: number; y: number; width: number; height: number },
    graph: SceneGraphLike,
    constraints?: SnapConstraints,
    departure: AutoLayoutDepartureProjection | null = null,
  ): { dx: number; dy: number; guides: SnapLine[] } {
    return measureDevWork(
      'drag.snap',
      () => {
        if (this.scope.disposed) return { dx: 0, dy: 0, guides: [] };
        let prepared = this.prepared.current;
        if (
          !prepared ||
          prepared.graph !== graph ||
          prepared.version !== graph.getVersion() ||
          prepared.stagingRevision !== this.context.staging?.revision ||
          prepared.departure !== departure
        ) {
          prepared = this.rebuild(graph, departure);
        }
        const viewport = this.context.state.getViewport();
        const threshold = getObjectSnapThreshold(viewport);
        const snapResult = prepared.index.compute(
          movingBounds,
          threshold,
          constraints,
        );

        return {
          dx: snapResult.x - movingBounds.x,
          dy: snapResult.y - movingBounds.y,
          guides: snapResult.guides,
        };
      },
      () => ({ anchors: this.anchorIds.length }),
    );
  }

  dispose(): void {
    this.scope.dispose();
  }

  private rebuild(
    graph: SceneGraphLike,
    departure: AutoLayoutDepartureProjection | null = null,
  ) {
    const prepared = {
      graph,
      version: graph.getVersion(),
      stagingRevision: this.context.staging?.revision,
      departure,
      index: this.buildIndex(graph, departure),
    };
    this.prepared.current = prepared;
    return prepared;
  }

  private buildIndex(
    graph: SceneGraphLike,
    departure: AutoLayoutDepartureProjection | null,
  ): SnapTargetIndex {
    return measureDevWork(
      'drag.snap-index',
      () => {
        // The carried roots may have temporary parents. Preserve the source
        // candidate set and update only the geometry that visibly reflowed.
        const targets = getSnapTargets(
          graph,
          [...this.anchorIds],
          withStagedRoots(this.context, this.excludeIds),
        );
        if (!departure) return new SnapTargetIndex(targets);
        return new SnapTargetIndex(
          targets.flatMap((target) => {
            if (!departure.affects(target.id)) return [target];
            const current = getSnapTarget(departure.graph, target.id);
            return current ? [current] : [];
          }),
        );
      },
      () => ({
        anchors: this.anchorIds.length,
        excluded: this.excludeIds.length,
      }),
    );
  }
}
