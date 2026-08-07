import { getSelectionBehavior } from './behavior';
import type { Scope } from './types';

/**
 * The rotation delta a Shift-held gesture applies to EVERY scope in the
 * selection, derived from the ANCHOR — the scope whose handle is being dragged.
 *
 * Measured in probes R3 / R1 / R3b / R3c: Shift pulls the ANCHOR'S ORIENTATION
 * onto a multiple of the step, and every other scope receives that same delta.
 * A scope that was 3 degrees off its neighbour stays 3 degrees off it.
 *
 * THE SNAP LANDS ON THE RESULTING ORIENTATION, NOT ON THE DELTA. The anchor's
 * current orientation is added in first, the SUM is snapped, and the
 * orientation is taken back out. An anchor already sitting at 7 degrees
 * therefore snaps to 15, not to 7 + 15. Snapping the bare delta gives the same
 * answer whenever the anchor sits at 0, which is why an unrotated selection
 * cannot tell the two rules apart.
 *
 * No dead zone: from 29 degrees the stop at 30 is a legal one-degree move.
 *
 * The sum carries the sign of the drag, so turning anti-clockwise needs no
 * branch of its own. Ties — a target exactly halfway between two stops —
 * resolve to the HIGHER stop on both sides of zero. That rule is monotonic: a
 * larger target never produces a smaller snap. Rounding halves away from zero
 * instead would make the stop straddling zero twice as wide as every other one,
 * a discontinuity the user would feel while dragging through the origin.
 *
 * A scope whose members disagree about their rotation reports orientation 0
 * (see `resolveScopes`), so its raw delta is snapped as-is — the honest answer
 * when there is no shared orientation to pull onto the grid.
 *
 * Returns the delta AFTER snapping; the caller applies it to every scope,
 * including the anchor.
 */
export function snapAnchorDelta(anchor: Scope, rawDeltaDeg: number): number {
  const { rotationSnapDegrees } = getSelectionBehavior();
  const target = anchor.orientation + rawDeltaDeg;
  const snapped = Math.round(target / rotationSnapDegrees) * rotationSnapDegrees;
  return snapped - anchor.orientation;
}
