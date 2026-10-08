import { measureDevWork } from '@repo/shared';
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

/** Gesture-owned snap state. Dropping the gesture drops the entire cache. */
export class DragSnapSession {
  private readonly context: SharedEngineContext;
  private readonly anchorIds: readonly string[];
  private readonly excludeIds: readonly string[];
  private graph: SceneGraphLike;
  private graphVersion: number;
  private targetIndex: SnapTargetIndex;

  constructor(
    context: SharedEngineContext,
    anchorIds: readonly string[],
    graph: SceneGraphLike,
    excludeIds: readonly string[],
  ) {
    this.context = context;
    this.anchorIds = [...anchorIds];
    this.excludeIds = [...excludeIds];
    this.graph = graph;
    this.graphVersion = graph.getVersion();
    this.targetIndex = this.buildIndex(graph);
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
        if (this.graph !== graph || this.graphVersion !== graph.getVersion()) {
          this.rebuild(graph);
        }
        const viewport = this.context.state.getViewport();
        const threshold = getObjectSnapThreshold(viewport);
        const snapResult = this.targetIndex.compute(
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

  private rebuild(graph: SceneGraphLike): void {
    this.graph = graph;
    this.graphVersion = graph.getVersion();
    this.targetIndex = this.buildIndex(graph);
  }

  private buildIndex(graph: SceneGraphLike): SnapTargetIndex {
    return measureDevWork(
      'drag.snap-index',
      () => {
        return new SnapTargetIndex(
          getSnapTargets(graph, [...this.anchorIds], this.excludeIds),
        );
      },
      () => ({
        anchors: this.anchorIds.length,
        excluded: this.excludeIds.length,
      }),
    );
  }
}
