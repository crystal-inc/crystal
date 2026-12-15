import type { Bounds } from '@repo/engine/geometry';
import { withStagedRoots } from '../../../core/arrivalStaging/snapExclusions';
import { createCacheScope, measureDevWork } from '@repo/shared';
import {
  getSnapTargets,
  getSnapTargetsForParent,
  getSnapTarget,
  getObjectSnapThreshold,
  getEqualSpacingTolerance,
  SnapTargetIndex,
  type EqualSpacingSegment,
  type SnapConstraints,
  type SnapLine,
  type SnapWriteError,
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
  // Graph identity/revision, the settled departure and the carried roots'
  // current parents invalidate it.
  private readonly prepared = this.scope.slot<{
    readonly graph: SceneGraphLike;
    readonly version: number;
    readonly stagingRevision: number | undefined;
    readonly departure: AutoLayoutDepartureProjection | null;
    readonly parentsKey: string;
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
   *
   * `currentParents` are the parents the carried roots are previewed in now:
   * a root dragged into another frame snaps to that frame and its children,
   * as well as to what surrounded it where the gesture began.
   */
  computeSnap(
    movingBounds: { x: number; y: number; width: number; height: number },
    graph: SceneGraphLike,
    constraints?: SnapConstraints,
    departure: AutoLayoutDepartureProjection | null = null,
    currentParents: readonly (string | null)[] = [],
  ): { dx: number; dy: number; guides: SnapLine[] } {
    return measureDevWork(
      'drag.snap',
      () => {
        if (this.scope.disposed) return { dx: 0, dy: 0, guides: [] };
        const parents = [...new Set(currentParents)].sort();
        const parentsKey = parents.join('\0');
        let prepared = this.prepared.current;
        if (
          !prepared ||
          prepared.graph !== graph ||
          prepared.version !== graph.getVersion() ||
          prepared.stagingRevision !== this.context.staging?.revision ||
          prepared.departure !== departure ||
          prepared.parentsKey !== parentsKey
        ) {
          prepared = this.rebuild(graph, departure, parents, parentsKey);
        }
        const viewport = this.context.state.getViewport();
        const threshold = getObjectSnapThreshold(viewport);
        // A move also snaps to equal gaps between its nearest neighbours.
        const snapResult = prepared.index.compute(movingBounds, threshold, {
          ...constraints,
          equalSpacing: true,
        });

        return {
          dx: snapResult.x - movingBounds.x,
          dy: snapResult.y - movingBounds.y,
          guides: snapResult.guides,
        };
      },
      () => ({ anchors: this.anchorIds.length }),
    );
  }

  /**
   * The equal gaps around the box actually drawn, measured on the index this
   * sample's snap prepared (so against the same drop projection).
   *
   * `writeError` is how far the whole-pixel write moved the box off the
   * snapped geometry on each axis (`reconcileSnapGuides`). A box centred on a
   * half pixel is written a half pixel to one side, which lengthens one gap
   * and shortens the other by that much: the pair is still the snap, so the
   * tolerance on that axis grows by twice the error.
   */
  equalSpacing(
    bounds: Bounds,
    writeError?: SnapWriteError,
  ): EqualSpacingSegment[] {
    return measureDevWork(
      'drag.equal-spacing',
      () => {
        const base = getEqualSpacingTolerance(this.context.state.getViewport());
        return (
          this.prepared.current?.index.equalSpacing(bounds, {
            x: base + 2 * Math.abs(writeError?.x ?? 0),
            y: base + 2 * Math.abs(writeError?.y ?? 0),
          }) ?? []
        );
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
    parents: readonly (string | null)[] = [],
    parentsKey = '',
  ) {
    const prepared = {
      graph,
      version: graph.getVersion(),
      stagingRevision: this.context.staging?.revision,
      departure,
      parentsKey,
      index: this.buildIndex(graph, departure, parents),
    };
    this.prepared.current = prepared;
    return prepared;
  }

  private buildIndex(
    graph: SceneGraphLike,
    departure: AutoLayoutDepartureProjection | null,
    parents: readonly (string | null)[],
  ): SnapTargetIndex {
    return measureDevWork(
      'drag.snap-index',
      () => {
        // The source candidate set stays; the parents the roots are previewed
        // in add theirs. Only the geometry that visibly reflowed is updated.
        const excluded = withStagedRoots(this.context, this.excludeIds);
        const targets = getSnapTargets(graph, [...this.anchorIds], excluded);
        const seen = new Set(targets.map((target) => target.id));
        for (const parentId of parents) {
          for (const target of getSnapTargetsForParent(
            graph,
            parentId,
            excluded,
          )) {
            if (seen.has(target.id)) continue;
            seen.add(target.id);
            targets.push(target);
          }
        }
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
