import type { Point } from '@repo/engine/geometry';

/**
 * The press that starts a move gesture, fully resolved by `SelectionHandler`
 * before the gesture exists — the drag never re-hit-tests the press.
 */
export interface NodeDragOrigin {
  /** The element that LEADS the gesture — the one whose reparenting is previewed. */
  readonly primaryId: string;
  /** The roots the gesture moves, snapshotted AFTER the press updated the selection. */
  readonly rootIds: readonly string[];
  /** Where the pointer grabbed, in world units. */
  readonly anchorWorld: Point;
}

// Press-time modifiers are deliberately absent: duplicate, axis lock and snap
// bypass all change mid-gesture, so they are read from each live `DragSample`.
