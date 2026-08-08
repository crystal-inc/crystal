import {
  concatAffine,
  invertAffine,
  mapAffineVector,
  IDENTITY_AFFINE,
  type Affine2D,
  type HandlePosition,
  type Point,
} from '@repo/engine/geometry';
import {
  applySelectionTransform,
  resizeScope,
  selectionBoxDeg,
  snapResizeCorrection,
  type Scope,
} from '@repo/engine/selection';
import { getFreeEdges, type SnapLine, type SnapTarget } from '@repo/engine/snapping';
import type { TransformComponent } from '@repo/engine/nodes';

/** What snapping needs from the scene, or `null` while the gesture is not
 *  snapping at all — Shift held, the mod-key bypass, or a scale. */
export interface ResizeSnapInput {
  readonly targets: SnapTarget[];
  /** Snap radius, already converted from screen pixels to world units. */
  readonly threshold: number;
}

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
 *
 * A SCALE IS THIS GESTURE WITH TWO INPUTS SET. It couples the axes whatever the
 * modifiers say, and its scopes arrive already carrying each member's subtree
 * (`carrySubtrees`, decided at gesture start). Neither is a different geometry,
 * which is why there is no second function here and no second place for shear
 * or mirroring to be handled differently.
 *
 * TWO THINGS ABOUT THE SCALE ARE OPEN QUESTIONS, NOT DECISIONS. Folding it into
 * this path changed both, and the audit of a reference design tool that froze
 * every other rule here covers neither, so what is below is the shared rule
 * rather than a preserved special case — which is the choice that keeps one
 * implementation, but it is not the same as knowing it is right:
 *
 *  1. WHICH AXIS A DIAGONAL CMD-DRAG TAKES ITS FACTOR FROM. The scale gesture
 *     used to blend both — `(w + h + dx + dy) / (w + h)` — while `resizeScope`'s
 *     uniform coupling takes the axis pushed hardest in ratio terms, which is
 *     what Shift on a plain resize has always done. Different feel on a
 *     diagonal; identical on an edge handle, where only one axis moves.
 *  2. SCALING A ROTATED GROUP. The old multi-selection path scaled the world
 *     AABB's corner while the single path scaled the element's CENTRE — the two
 *     already disagreed with each other — and everything now measures in the box
 *     frame `selectionBoxDeg` publishes, which is the element's own for a lone
 *     element and axis-aligned above one. Only the turned case moves.
 *
 * Both want a probe. Preserving either by adding a knob would be a permanent
 * config field bought with an unmeasured behaviour, which is the trade this
 * project does not make.
 *
 * SNAPPING IS AN INPUT, NOT A REWRITE OF THE RESULT. `snapResizeCorrection`
 * answers where the gesture has landed the selection and what correction puts
 * that box on a nearby target; the correction rides on the LEFT of each scope's
 * matrix, so a snapped element is placed by the same composition an unsnapped one
 * is. Pass `null` and nothing is corrected and no guide is reported.
 */
export function resizeSelectionScopes(
  scopes: readonly Scope[],
  handle: HandlePosition,
  delta: Point,
  modifiers: { shift: boolean; alt: boolean; scale: boolean },
  snap: ResizeSnapInput | null,
): {
  readonly updates: Map<string, Partial<TransformComponent>>;
  readonly guides: SnapLine[];
} {
  // TODO(S4): this mapping reproduces today's behaviour. The audit probe for
  // Shift / Alt on a multi-element selection has not confirmed it yet — when it
  // lands, THESE TWO LINES change, not the geometry.
  const anchor = modifiers.alt ? 'center' : 'opposite';
  const coupling = modifiers.shift || modifiers.scale ? 'uniform' : 'free';
  const boxDeg = selectionBoxDeg(scopes);

  // Each placement keeps its scope's own bridge out to world space, taken ONCE
  // where it is derived: the drag arrives in world space and has to come in, and
  // the snap correction is measured out there and has to come back. Carrying it
  // on the placement rather than in a second array beside it is what keeps those
  // two uses provably about the same scope.
  const placements = scopes.map((scope) => {
    const toParent = invertAffine(scope.parentWorld);
    return {
      scope,
      toParent,
      matrix: resizeScope(scope, {
        handle,
        delta: mapAffineVector(toParent, delta),
        anchor,
        coupling,
        boxDeg,
      }),
    };
  });

  const { correction, guides } = snap
    ? snapResizeCorrection(
        placements,
        getFreeEdges(handle, modifiers.alt),
        snap.targets,
        snap.threshold,
      )
    : { correction: IDENTITY_AFFINE, guides: [] as SnapLine[] };

  const updates = applySelectionTransform(
    // The correction rides on the LEFT — it acts on where the gesture already
    // put the selection — and is carried into the scope's own space on the way,
    // because that is the space every matrix in this module speaks. With no
    // snap in range the correction is the identity and this reproduces `matrix`
    // cell for cell.
    placements.map(({ scope, toParent, matrix }) => ({
      scope,
      matrix: concatAffine(inScopeSpace(correction, scope, toParent), matrix),
    })),
  );
  return { updates, guides };
}

/** A world-space matrix, re-expressed in one scope's parent space. */
function inScopeSpace(matrix: Affine2D, scope: Scope, toParent: Affine2D): Affine2D {
  return concatAffine(toParent, concatAffine(matrix, scope.parentWorld));
}
