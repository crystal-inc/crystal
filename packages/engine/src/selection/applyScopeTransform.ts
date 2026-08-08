import {
  concatAffine,
  decomposeAffine,
  invertAffine,
  mapAffinePoint,
  transformAffine,
  IDENTITY_AFFINE,
  type Affine2D,
} from '../geometry';
import type { TransformComponent } from '../nodes/types';
import type { Scope, ScopeMember } from './types';

/**
 * Where one node's INTERIOR sits in the scope's space — the frame the boxes
 * nested inside it are measured against.
 *
 * TWO SIDES, BECAUSE THE FRAME ITSELF MOVES. A descendant's patch has to come
 * back in the space its parent will occupy AFTER the gesture, not the one it
 * occupied before: the parent is being transformed too, and a patch measured
 * against the old frame would be read against the new one, counting the
 * parent's own displacement twice. Freezing a single frame and using it on both
 * sides looks right and IS right for exactly one family of matrices — those
 * whose fixed point is the container's own origin, which is what a
 * corner-anchored drag produces and therefore what any fixture written by hand
 * would check. Alt-anchored drags hold a different point still and are where it
 * comes apart.
 */
interface Frame {
  /** Out of the frame and into the scope's space, as it stood at gesture start. */
  readonly toScope: Affine2D;
  /** Back out of the scope's space, into where the frame has MOVED to. */
  readonly fromScope: Affine2D;
}

/**
 * The scope's own parent — the frame every SELECTED member is expressed
 * against. It is the identity on both sides, and both sides being the identity
 * is what makes a selection-only scope produce, bit for bit, the numbers a
 * plain `matrix · local` produced before frames existed
 * (`__tests__/selection/invariants/scopeTransform.invariants.test.ts`).
 */
const SCOPE_PARENT_FRAME: Frame = {
  toScope: IDENTITY_AFFINE,
  fromScope: IDENTITY_AFFINE,
};

/**
 * Apply a scope's matrix to each of its members and read the result back out as
 * box fields.
 *
 * THE ONE PLACE A GESTURE MEETS A MEMBER. Every selection gesture — move,
 * resize, scale, rotate, flip — reduces to a single matrix in the scope's parent
 * space, so composing it onto an element is always the same act. Rotation, shear
 * and mirroring are therefore handled once, here, instead of once per gesture,
 * and a new gesture only has to say what its matrix is.
 *
 * EACH MEMBER IS CONJUGATED THROUGH ITS OWN FRAME — `A⁻¹ · M · A · L`, where `A`
 * carries the member's parent space into the scope's. For a selected member `A`
 * is the identity and this is the plain `M · L` it has always been. For a member
 * carried inside another (a `CarriedMember`) it is the chain of boxes it is
 * nested in, which is why "scale a container and everything in it" needs no
 * second geometry: it is this one, with a longer member list.
 *
 * PURE, over a SNAPSHOT. The `Scope` carries each member's transform as it was
 * when the gesture began, so this needs no graph and a scene change mid-gesture
 * cannot alter the answer. Every frame is likewise rebuilt from that snapshot
 * composed with a freshly-supplied matrix, never from the previous frame's
 * output — so however long a drag runs, a member's box is decomposed and
 * recomposed exactly once, and there is no round-trip for error to accumulate
 * over. (Read against the transformer implementations that recompute their
 * start state from live nodes each frame: that is the same formula with the
 * opposite lifetime, and it is where their mirrored-node drift comes from.)
 *
 * It reads `members` and `carried` and nothing else: `bounds`, `orientation`,
 * `parentId` and `parentWorld` describe the scope as a whole and belong to
 * whatever built the matrix.
 *
 * `matrix` is expressed in the scope's parent space, and so are the patches that
 * come back — they are local transforms, ready to be written to the node.
 */
export function applyScopeTransform(
  scope: Scope,
  matrix: Affine2D,
): Map<string, Partial<TransformComponent>> {
  const patches = new Map<string, Partial<TransformComponent>>();

  // Only a node something is nested INSIDE needs its frame kept, so a scope
  // carrying nothing builds none and inverts nothing.
  const containers = new Set(scope.carried.map((member) => member.containerId));
  const frames = new Map<string, Frame>();

  const place = (member: ScopeMember, frame: Frame): void => {
    const local = transformAffine(member.transform);
    const composed = concatAffine(
      concatAffine(frame.fromScope, concatAffine(matrix, frame.toScope)),
      local,
    );
    const box = boxFromComposed(member.transform, composed);
    patches.set(member.id, box);
    if (containers.has(member.id)) {
      frames.set(member.id, {
        toScope: concatAffine(frame.toScope, local),
        fromScope: concatAffine(invertAffine(transformAffine(box)), frame.fromScope),
      });
    }
  };

  for (const member of scope.members) place(member, SCOPE_PARENT_FRAME);

  for (const member of scope.carried) {
    const frame = frames.get(member.containerId);
    // `carried` is ordered parents first and every `containerId` names another
    // entry of this scope, so the frame is always present by the time it is
    // read. A hand-built scope that breaks that ordering gets its member left
    // alone rather than placed against the scope's own parent, which would put
    // it somewhere nobody asked for.
    if (!frame) continue;
    place(member, frame);
  }

  return patches;
}

/** Read a composed matrix back out as the box the model stores. */
function boxFromComposed(
  transform: TransformComponent,
  composed: Affine2D,
): TransformComponent {
  const { rotation, skew, scaleX, scaleY } = decomposeAffine(composed);

  // THE SIZE ABSORBS THE SCALE. The model has no scale fields — `width` and
  // `height` are the parallelogram's side lengths — so a matrix that stretches
  // an axis has to land as a longer side. `transformAffine` builds both axes
  // as UNIT vectors, so the composed matrix's column lengths ARE the factors
  // by which this matrix lengthens the member's own sides.
  //
  // `scaleX` carries the mirror sign (see `decomposeAffine`) and a side length
  // is never negative, so the sign is dropped here and recovered as
  // `flipHorizontal` below. `scaleY` is a length and never negative.
  const width = transform.width * Math.abs(scaleX);
  const height = transform.height * scaleY;

  // POSITION COMES FROM THE CENTRE, NOT FROM A CORNER. `x`/`y` are the origin
  // the box's size extends from BEFORE rotation and skew are applied about its
  // centre, so the image of the member's local `(0, 0)` is its SPUN corner and
  // not its new origin. The centre is the one point that survives the trip:
  // `transformAffine` sends local `(w/2, h/2)` to `(x + w/2, y + h/2)` at any
  // orientation, so wherever the composed matrix puts the old centre is where
  // the new box must be centred.
  //
  // At rotation 0 the corner route happens to agree, which is exactly why
  // getting this wrong stays invisible until something is turned.
  const centre = mapAffinePoint(composed, {
    x: transform.width / 2,
    y: transform.height / 2,
  });

  return {
    x: centre.x - width / 2,
    y: centre.y - height / 2,
    width,
    height,
    rotation,
    // MIRRORING IS READ OFF THE COMPOSED MATRIX, not toggled against the
    // member's stored flag: `composed` already contains the member's own
    // reflection, so consulting the flag as well would count it twice and
    // un-mirror an element nobody flipped.
    //
    // `skew` and `flipHorizontal` are always emitted, including at their
    // neutral values. A patch is MERGED onto the node's transform, so a field
    // left out keeps whatever was there before — an omission would strand a
    // shear or a reflection that the new matrix has undone.
    skew,
    flipHorizontal: scaleX < 0,
  };
}
