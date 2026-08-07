import {
  concatAffine,
  decomposeAffine,
  mapAffinePoint,
  transformAffine,
  type Affine2D,
} from '../geometry';
import type { TransformComponent } from '../nodes/types';
import type { Scope } from './types';

/**
 * Apply a scope's matrix to each of its members and read the result back out as
 * box fields.
 *
 * THE ONE PLACE A GESTURE MEETS A MEMBER. Every selection gesture — move,
 * resize, rotate, flip — reduces to a single matrix in the scope's parent space,
 * so composing it onto an element is always the same act. Rotation, shear and
 * mirroring are therefore handled once, here, instead of once per gesture, and a
 * new gesture only has to say what its matrix is.
 *
 * PURE, over a SNAPSHOT. The `Scope` carries each member's transform as it was
 * when the gesture began, so this needs no graph and a scene change mid-gesture
 * cannot alter the answer. It reads `members` and nothing else: `bounds`,
 * `orientation`, `parentId` and `parentWorld` describe the scope as a whole and
 * belong to whatever built the matrix.
 *
 * `matrix` is expressed in the scope's parent space, and so are the patches that
 * come back — they are local transforms, ready to be written to the node.
 */
export function applyScopeTransform(
  scope: Scope,
  matrix: Affine2D,
): Map<string, Partial<TransformComponent>> {
  const patches = new Map<string, Partial<TransformComponent>>();

  for (const { id, transform } of scope.members) {
    const composed = concatAffine(matrix, transformAffine(transform));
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

    patches.set(id, {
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
    });
  }

  return patches;
}
