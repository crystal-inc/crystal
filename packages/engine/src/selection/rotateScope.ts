import {
  concatAffine,
  rotationAffine,
  translateAffine,
  type Affine2D,
  type Point,
} from '../geometry';
import { scopePivot } from './scopePivot';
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
 * THE PIVOT CANNOT DRIFT. It defaults to {@link scopePivot}, measured from the
 * scope — and a `Scope` is an immutable snapshot taken when the gesture began
 * and fed back unchanged on every pointer-move frame. So the point is frozen by
 * the gesture's lifecycle, not by this function remembering to cache it. A
 * pivot recomputed from the LIVE graph would chase the members it is moving.
 *
 * The `pivot` override exists for the gesture that lets the user drag the
 * rotation centre somewhere else; it takes the caller's point as given.
 */
export function rotateScope(
  scope: Scope,
  input: { readonly pivot?: Point; readonly deltaDeg: number },
): Affine2D {
  const pivot = input.pivot ?? scopePivot(scope);
  return concatAffine(
    concatAffine(translateAffine(pivot.x, pivot.y), rotationAffine(input.deltaDeg)),
    translateAffine(-pivot.x, -pivot.y),
  );
}
