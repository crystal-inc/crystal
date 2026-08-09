import {
  concatAffine,
  rotationAffine,
  translateAffine,
  type Affine2D,
  type Point,
} from '../geometry';
import type { Scope } from './types';

/**
 * The matrix a rotation gesture applies to a scope — a RIGID BODY turn about
 * the pivot, in the scope's parent space.
 *
 * Composed as `translate(pivot) · rotate(δ) · translate(-pivot)`: the pivot is
 * brought to the origin, the turn happens there, and everything is carried
 * back. Drop the last step and the whole selection flies off by the pivot's own
 * offset — which stays invisible for a scope that happens to sit on the origin.
 *
 * `applyScopeTransform` is what turns this into per-member patches, so nothing
 * about individual members is decided here: a rotation is one matrix for the
 * whole scope, which is what makes the members move as one body rather than
 * each spinning in place.
 *
 * The gesture owner chooses and freezes the pivot before calling this function.
 * `rotateScope` consumes that point without deriving another one from the scope,
 * so pivot lifetime belongs to `SelectionRotationSession` / `RotationStart`.
 */
export function rotateScope(
  _scope: Scope,
  input: { readonly pivot: Point; readonly deltaDeg: number },
): Affine2D {
  return concatAffine(
    concatAffine(
      translateAffine(input.pivot.x, input.pivot.y),
      rotationAffine(input.deltaDeg),
    ),
    translateAffine(-input.pivot.x, -input.pivot.y),
  );
}
