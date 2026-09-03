import { computeSnap, getSnapTargets, SNAP_THRESHOLD } from '@repo/engine/snapping';
import { screenDistanceToWorld } from '@repo/engine/geometry';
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
   * Compute snap correction for the given moving bounds.
   *
   * `anchorIds` are the nodes whose neighbourhood supplies the candidates —
   * always the COMMITTED nodes the gesture measures from, because a preview
   * ghost has no entry in `graph` to walk siblings from. `excludeIds` are the
   * candidates the gesture may not land on, and it defaults to the anchors
   * because for a Move they are the same nodes. A Duplicate passes an empty
   * exclude set: its copies are ghosts, and the sources they were made from are
   * exactly what the user wants to line them up against.
   *
   * @returns { dx, dy } delta to add to the primary node's target position.
   */
  computeSnap(
    movingBounds: { x: number; y: number; width: number; height: number },
    anchorIds: string[],
    graph: SceneGraphLike,
    excludeIds: readonly string[] = anchorIds,
  ): { dx: number; dy: number } {
    const siblings = getSnapTargets(graph, anchorIds, excludeIds);
    const viewport = this.context.state.getViewport();
    const threshold = screenDistanceToWorld(SNAP_THRESHOLD, viewport);
    const snapResult = computeSnap(movingBounds, siblings, threshold);

    const snapGuideStore = this.context.getPlugin<SnapGuideStore>('snap');
    snapGuideStore?.setGuides(snapResult.guides);

    return {
      dx: snapResult.x - movingBounds.x,
      dy: snapResult.y - movingBounds.y,
    };
  }

  clearGuides(): void {
    this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
  }
}
