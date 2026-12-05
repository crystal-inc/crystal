import { withStagedRoots } from '../../../core/arrivalStaging/snapExclusions';
import { createCacheScope, measureDevWork } from '@repo/shared';
import {
  getSnapTargets,
  getObjectSnapThreshold,
  SnapTargetIndex,
  type SnapConstraints,
} from '@repo/engine/snapping';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { SnapGuideStore } from '../../../render-core/chrome/SnapGuideStore';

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
  // Graph identity/revision invalidates it; terminal disposal falls back to no snap.
  private readonly prepared = this.scope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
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
   * @returns { dx, dy } delta to add to the primary node's target position.
   */
  computeSnap(
    movingBounds: { x: number; y: number; width: number; height: number },
    graph: SceneGraphLike,
    constraints?: SnapConstraints,
  ): { dx: number; dy: number } {
    return measureDevWork(
      'drag.snap',
      () => {
        if (this.scope.disposed) return { dx: 0, dy: 0 };
        let prepared = this.prepared.current;
        if (
          !prepared ||
          prepared.graph !== graph ||
          prepared.version !== graph.getVersion()
        ) {
          prepared = this.rebuild(graph);
        }
        const viewport = this.context.state.getViewport();
        const threshold = getObjectSnapThreshold(viewport);
        const snapResult = prepared.index.compute(
          movingBounds,
          threshold,
          constraints,
        );

        const snapGuideStore = this.context.getPlugin<SnapGuideStore>('snap');
        snapGuideStore?.setGuides(snapResult.guides);

        return {
          dx: snapResult.x - movingBounds.x,
          dy: snapResult.y - movingBounds.y,
        };
      },
      () => ({ anchors: this.anchorIds.length }),
    );
  }

  dispose(): void {
    this.scope.dispose();
  }

  private rebuild(graph: SceneGraphLike) {
    const prepared = {
      graph,
      version: graph.getVersion(),
      index: this.buildIndex(graph),
    };
    this.prepared.current = prepared;
    return prepared;
  }

  private buildIndex(graph: SceneGraphLike): SnapTargetIndex {
    return measureDevWork(
      'drag.snap-index',
      () => {
        return new SnapTargetIndex(
          getSnapTargets(
            graph,
            [...this.anchorIds],
            withStagedRoots(this.context, this.excludeIds),
          ),
        );
      },
      () => ({
        anchors: this.anchorIds.length,
        excluded: this.excludeIds.length,
      }),
    );
  }
}
