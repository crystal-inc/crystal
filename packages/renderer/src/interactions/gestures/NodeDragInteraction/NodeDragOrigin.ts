import type { Point } from '@repo/engine/geometry';

/**
 * Everything a move gesture needs to know about the press that started it,
 * settled by the pointing adapter BEFORE the gesture exists.
 *
 * The drag module used to answer these questions for itself — it hit-tested,
 * drilled, and updated the selection inside its own `onPointerDown`. That made
 * it a second pointing adapter beside `SelectionHandler`, and the two agreed
 * only for as long as nobody changed one of them: a press the handler resolved
 * to a guarded parent was re-resolved by the drag straight back into the child.
 * One press now produces one answer, and this is the shape it takes.
 *
 * A plain readonly record with no behaviour, deliberately. It is a VALUE handed
 * across a seam, so a gesture can be replayed, logged or projected from it, and
 * a new question about the press is a new field rather than a new call back
 * into the handler.
 */
export interface NodeDragOrigin {
  /** The element that LEADS the gesture — the one whose reparenting is previewed. */
  readonly primaryId: string;
  /**
   * The roots the gesture moves, snapshotted AFTER the press applied its
   * selection rule, so it is the selection the gesture will actually carry
   * rather than the one that happened to be held a moment earlier.
   */
  readonly rootIds: readonly string[];
  /** Where the pointer grabbed, in world units. */
  readonly anchorWorld: Point;
}

// The keys held AT THE PRESS are deliberately not here. Every modifier decision
// a drag makes — duplicate, axis lock, snap bypass — is read from the live
// `DragSample`, because all three can be pressed and released mid-gesture; a
// press-time copy would be a second answer that is right only until the user
// lifts a finger.
