import { boundsFromPoints, mapAffinePoint, rotationAffine, type Point } from '../geometry';
import { memberCorners } from './resolveScopes';
import type { Scope } from './types';

/**
 * The point a scope turns about — the centre of the selection box the USER SEES.
 *
 * `scope.bounds` is an axis-aligned box in PARENT space, and its centre is the
 * obvious candidate. It is the wrong one as soon as the members share a
 * rotation: the box drawn around a turned selection is turned with it (that is
 * what `orientation` records), and an oriented box and its axis-aligned hull
 * only share a centre when the layout happens to be symmetric. Turning a
 * selection about a point outside the frame the user grabbed is a defect they
 * can see, so the union is measured in the SCOPE'S OWN FRAME instead: parent
 * space rotated by `orientation` about the parent origin, where the members are
 * axis-aligned again. The centre of that box is then carried back into parent
 * space, which is the only space the rest of the pipeline speaks.
 *
 * At `orientation === 0` the scope frame IS the parent frame, both rotations
 * collapse to the identity, and the result is bit-for-bit the centre of
 * `scope.bounds` — every frozen audit value is a rotation-0 case and none of
 * them shifts.
 *
 * A scope whose members DISAGREE about their rotation reports orientation 0
 * (see `resolveScopes`), and the axis-aligned centre is then the honest answer:
 * there is no shared frame to measure a tighter box in.
 *
 * Reads `members` and `orientation` and nothing else. `bounds` is deliberately
 * untouched — reaching for it is precisely the mistake above.
 */
export function scopePivot(scope: Scope): Point {
  const toScopeFrame = rotationAffine(-scope.orientation);
  const inScopeFrame = boundsFromPoints(
    scope.members
      .flatMap(memberCorners)
      .map((corner) => mapAffinePoint(toScopeFrame, corner)),
  );

  return mapAffinePoint(rotationAffine(scope.orientation), {
    x: inScopeFrame.x + inScopeFrame.width / 2,
    y: inScopeFrame.y + inScopeFrame.height / 2,
  });
}
