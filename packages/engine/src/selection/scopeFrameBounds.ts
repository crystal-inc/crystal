import { boundsFromPoints, mapAffinePoint, rotationAffine, type Bounds } from '../geometry';
import { memberCorners } from './memberCorners';
import type { Scope } from './types';

/**
 * The union of a scope's members measured in the SCOPE'S OWN FRAME — parent
 * space turned by `orientation` about the parent origin — where members that
 * share that orientation are axis-aligned again.
 *
 * THIS IS THE BOX THE USER SEES. The selection box drawn around a turned
 * selection is turned with it, and its handles ride ITS edges, so the pivot a
 * rotation turns about and the edge a resize holds still are both points of this
 * box. `scope.bounds` is the axis-aligned hull in PARENT space; the two agree
 * only when the layout happens to be symmetric or the orientation is zero, and
 * reaching for it is the mistake this module exists to avoid.
 *
 * The result is in FRAME coordinates, not parent coordinates. A caller that
 * needs a point of it back in parent space maps it through
 * `rotationAffine(scope.orientation)`; a caller that needs to act on the box —
 * a resize — stays in the frame and rotates its whole matrix back at the end.
 *
 * At `orientation === 0` both rotations collapse to the identity and this is
 * bit-for-bit the parent-space union, which is what keeps every rotation-0 audit
 * value from shifting.
 *
 * Reads `members` and `orientation` and nothing else.
 */
export function scopeFrameBounds(scope: Scope): Bounds {
  const toScopeFrame = rotationAffine(-scope.orientation);
  return boundsFromPoints(
    scope.members
      .flatMap(memberCorners)
      .map((corner) => mapAffinePoint(toScopeFrame, corner)),
  );
}
