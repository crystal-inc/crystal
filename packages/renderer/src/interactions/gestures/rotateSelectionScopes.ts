import { wrapSignedDegrees, type Point } from '@repo/engine/geometry';
import type { TransformComponent } from '@repo/engine/nodes';
import {
  applySelectionTransform,
  rotateScope,
  snapAnchorDelta,
  type Scope,
} from '@repo/engine/selection';

const RAD_TO_DEG = 180 / Math.PI;

/**
 * How far the cursor has turned about the selection's centre since the grab —
 * the SHORTEST turn, in degrees.
 *
 * `atan2` reports an angle in `(-180, 180]`, so subtracting two of them jumps by
 * a full turn the moment the cursor crosses the seam behind the selection: a
 * gentle 30 degrees one way past that line reads as 330 degrees the other.
 *
 * NOTHING DOWNSTREAM CAN TELL, TODAY. A full turn is the identity matrix, and
 * `snapAnchorDelta` is periodic in it too as long as the snap step divides the
 * circle — which the measured 15 does. This is therefore not a fix for a symptom
 * the user sees; it is here so that the number this function calls a delta IS
 * the turn the user made. Without it the snap rule would be handed a value a lap
 * away from the gesture, and its correctness would rest on a divisibility
 * relation that neither module states and that a re-measurement of the step
 * could quietly end.
 */
function shortestTurnDeg(fromAngleRad: number, toAngleRad: number): number {
  return wrapSignedDegrees((toAngleRad - fromAngleRad) * RAD_TO_DEG);
}

/**
 * Turn a rotation drag into one transform patch per selected member.
 *
 * EACH SCOPE TURNS ABOUT ITS OWN PIVOT. A selection is split into scopes — one
 * per shared parent — before the gesture starts, and each of them receives the
 * same angle but pivots on its own centre. Members that share a parent therefore
 * still move as one rigid body, while a selection reaching into two frames no
 * longer swings the far frame's contents around a centre that lies outside both.
 *
 * THE ANGLE IS MEASURED ONCE, ABOUT THE BOX THE USER GRABBED. `handleCentre` is
 * the centre of THAT box in WORLD space — the selection draws one box per scope,
 * and the rotation control the user is dragging orbits the centre of its own.
 * A rotation angle survives being carried into a scope's parent space unchanged
 * (conjugating a rotation by an orientation-preserving matrix preserves its
 * angle), so the one world-space delta is applied verbatim in every scope's own
 * space.
 *
 * SHIFT SNAPS THE ANCHOR'S RESULTING ORIENTATION, and the resulting DELTA is
 * shared. That is `snapAnchorDelta`'s rule and the single snap primitive in the
 * product: a lone element is a one-member scope and goes through exactly this
 * path, so it cannot drift from the multi-selection case. MEASURED (probe R3c):
 * two scopes at 22° and 23°, Shift-dragging the 23° scope's own handle, land on
 * 29° and 30° — the DRAGGED scope snaps to a multiple of 15 and every other one
 * takes the same delta. So `anchor` is the scope whose control was grabbed, and
 * the caller is the only place that knows which that was.
 *
 * PATCHES COME BACK IN EACH SCOPE'S PARENT SPACE — that is the only space in
 * which a scope's transform is defined, and it is what the commit writes.
 *
 * ONLY POSITION AND ANGLE ARE CARRIED. A rigid turn cannot change a member's
 * size, its shear or its reflection: the composed matrix's column lengths, the
 * angle between its columns and its determinant's sign are all left alone by a
 * rotation. Re-emitting them would write floating-point noise back into fields
 * nobody moved — and a size that changed by 1e-14 would rescale a polyline's
 * points, which IS visible.
 *
 * That restriction lives in the VALUE, not in the type. Both selection gestures
 * return the one patch vocabulary, `Partial<TransformComponent>`, because the
 * caller merges them into a single map and any narrowing evaporates at that join
 * anyway. Which keys a rotation puts in its patch is this function's rule, and
 * it is asserted rather than declared (`rotateSelectionScopes.test.ts`).
 */
export function rotateSelectionScopes(
  scopes: readonly Scope[],
  anchor: Scope,
  handleCentre: Point,
  startAngleRad: number,
  cursor: Point,
  shift: boolean,
): Map<string, Partial<TransformComponent>> {
  const rawDeltaDeg = shortestTurnDeg(
    startAngleRad,
    Math.atan2(cursor.y - handleCentre.y, cursor.x - handleCentre.x),
  );
  const deltaDeg = shift ? snapAnchorDelta(anchor, rawDeltaDeg) : rawDeltaDeg;

  const updates = applySelectionTransform(
    scopes.map((scope) => ({ scope, matrix: rotateScope(scope, { deltaDeg }) })),
  );

  // Trim to the fields a rigid turn owns, by ALLOW-LIST rather than by deleting
  // the rest: a field added to the transform component later must arrive here to
  // be written, not leak in because nobody remembered to exclude it.
  for (const [id, patch] of updates) {
    updates.set(id, { x: patch.x, y: patch.y, rotation: patch.rotation });
  }
  return updates;
}
