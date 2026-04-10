/**
 * Handles alt-drag duplication for NodeDragInteraction.
 *
 * Duplication is deferred until the pointer actually crosses the drag threshold,
 * so a plain alt+click doesn't leave behind a stray instance/clone.
 *
 * Owns a DragTracker internally. Consumers call `arm()` on pointerdown and
 * `tryConsume(point)` on each move — once the threshold is crossed, the duplicate
 * is created and the new node id is returned exactly once.
 */
import type { Point } from '@repo/engine/geometry';
import type { EngineContext } from '../../../core/EnginePlugin';
import { duplicateForDrag } from './DuplicateOnDrag';
import { DragTracker } from '../../helpers/DragTracker';

export class AltDragDuplicator {
  private readonly tracker = new DragTracker();
  private sourceNodeId: string | null = null;
  private readonly context: EngineContext;

  constructor(context: EngineContext) {
    this.context = context;
  }

  /** Remember the source node and begin tracking. Call on pointerdown. */
  arm(sourceNodeId: string, point: Point): void {
    this.sourceNodeId = sourceNodeId;
    this.tracker.begin(point);
  }

  /** True while waiting for the pointer to move past the threshold. */
  get isPending(): boolean {
    return this.sourceNodeId !== null;
  }

  /**
   * Call on each pointermove. If the pointer has moved past the drag threshold,
   * performs the duplication and returns the new node id. Otherwise returns null.
   * After a successful call, `isPending` becomes false — subsequent calls are no-ops.
   */
  tryConsume(point: Point): string | null {
    if (!this.sourceNodeId) return null;
    const info = this.tracker.update(point);
    if (!info || !info.pastThreshold) return null;

    const newId = duplicateForDrag(this.context, this.sourceNodeId);
    this.clear();
    return newId;
  }

  clear(): void {
    this.sourceNodeId = null;
    this.tracker.end();
  }
}
