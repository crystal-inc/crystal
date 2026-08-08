import {
  invertAffine,
  mapAffineVector,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import {
  applyScopeTransform,
  resizeScope,
  selectionBoxDeg,
  type Scope,
} from '@repo/engine/selection';
import type { TransformComponent } from '@repo/engine/nodes';

/**
 * Turn a resize drag into one transform patch per selected member.
 *
 * EACH SCOPE GROWS FROM ITS OWN ANCHOR. A selection is split into scopes — one
 * per shared parent — before the gesture starts, and each of them receives the
 * same handle and the same drag but measures its own box. Members that share a
 * parent therefore still stretch as one box, while a selection reaching into two
 * frames no longer re-lays-out each frame's contents inside a hull that belongs
 * to neither. It is the split the rotation gesture was measured to make, applied
 * to the other transform that has a fixed point.
 *
 * ONE BOX ANGLE FOR THE WHOLE SELECTION. Every scope is drawn its own box, but
 * whether those boxes are TURNED is a fact about the selection rather than about
 * any one of them — {@link selectionBoxDeg} owns the rule and the measurement
 * behind it, and the answer is 0 for every selection holding more than one
 * element. Deriving it per scope would turn each box in a two-frame selection
 * and grow each member along its own axis, when what the user is dragging is a
 * pair of upright boxes.
 *
 * THE DRAG ARRIVES IN WORLD SPACE and every scope works in its parent's, so it
 * is mapped through the inverse of the parent's world affine — a rotation for a
 * turned ancestor and the identity for the unrotated ones, which is every case
 * the audit covers. Without it, dragging the east handle of an element inside a
 * turned frame would push along the parent's axis rather than the one the user
 * sees.
 *
 * PATCHES COME BACK IN EACH SCOPE'S PARENT SPACE — the only space in which a
 * scope's transform is defined, and what the commit writes.
 *
 * SIZE, SHEAR AND REFLECTION ARE ALL CARRIED. Unlike a rotation, a resize can
 * change every field: stretching a box along an axis a member is not aligned
 * with turns it into a parallelogram, and dragging a handle past its anchor
 * mirrors it. `applyScopeTransform` reads all of that off the composed matrix,
 * so nothing here has to know which of them happened.
 */
export function resizeSelectionScopes(
  scopes: readonly Scope[],
  handle: HandlePosition,
  delta: Point,
  modifiers: { shift: boolean; alt: boolean },
): Map<string, Partial<TransformComponent>> {
  // TODO(S4): this mapping reproduces today's behaviour. The audit probe for
  // Shift / Alt on a multi-element selection has not confirmed it yet — when it
  // lands, THESE TWO LINES change, not the geometry.
  const anchor = modifiers.alt ? 'center' : 'opposite';
  const coupling = modifiers.shift ? 'uniform' : 'free';
  const boxDeg = selectionBoxDeg(scopes);

  const updates = new Map<string, Partial<TransformComponent>>();
  for (const scope of scopes) {
    const matrix = resizeScope(scope, {
      handle,
      delta: mapAffineVector(invertAffine(scope.parentWorld), delta),
      anchor,
      coupling,
      boxDeg,
    });
    for (const [id, patch] of applyScopeTransform(scope, matrix)) {
      updates.set(id, patch);
    }
  }
  return updates;
}
