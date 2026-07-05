/**
 * Handles alt-drag duplication for NodeDragInteraction.
 *
 * Duplication is deferred until the pointer actually crosses the drag threshold,
 * so a plain alt+click doesn't leave behind stray copies.
 *
 * Supports multi-selection: arm with ALL selected node IDs + the primary
 * (the node under the cursor). On threshold cross, every armed node is
 * duplicated, the copies are selected, and the primary copy's ID is returned
 * so the caller can swap the drag target.
 */
import type { Point } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import { duplicateAllForDrag } from './DuplicateOnDrag';
import { DragTracker } from '../../helpers/DragTracker';

export class AltDragDuplicator {
  private readonly tracker = new DragTracker();
  private sourceNodeIds: string[] = [];
  private primaryId: string | null = null;
  private readonly context: SharedEngineContext;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /** Remember the source nodes and begin tracking. Call on pointerdown. */
  arm(sourceNodeIds: string[], primaryId: string, point: Point): void {
    this.sourceNodeIds = sourceNodeIds;
    this.primaryId = primaryId;
    this.tracker.begin(point);
  }

  /** True while waiting for the pointer to move past the threshold. */
  get isPending(): boolean {
    return this.sourceNodeIds.length > 0;
  }

  /**
   * Call on each pointermove. Once the threshold is crossed, duplicates all
   * armed nodes, selects the copies, and returns the primary copy's ID.
   * Subsequent calls are no-ops (returns null).
   */
  tryConsume(point: Point): string | null {
    if (this.sourceNodeIds.length === 0 || !this.primaryId) return null;
    const info = this.tracker.update(point);
    if (!info || !info.pastThreshold) return null;

    const newPrimaryId = duplicateAllForDrag(
      this.context,
      this.sourceNodeIds,
      this.primaryId,
    );
    this.clear();
    return newPrimaryId;
  }

  clear(): void {
    this.sourceNodeIds = [];
    this.primaryId = null;
    this.tracker.end();
  }
}
