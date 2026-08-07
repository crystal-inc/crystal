import { boundsFromPoints, mapAffinePoint, rotationAffine, type Bounds } from '../geometry';
import { memberCorners } from './memberCorners';
import type { Scope } from './types';

/**
 * The union of a scope's members measured in the SCOPE'S OWN FRAME — parent
 * space turned by `orientation` about the parent origin — where members that
 * share that orientation are axis-aligned again.
 *
 * THIS IS NOT THE BOX THE USER SEES. It once was: this module was built on a
 * reading of the audit in which a turned selection is drawn in its own frame. A
 * later measurement settled it the other way — a lopsided pair sharing 30°
 * reports a selection box that is the AXIS-ALIGNED union of the two turned
 * rectangles, and its centre is the point a rotation turns about (the numbers are
 * in the header of `__tests__/selection/__goldens__/scopeTransforms.ts`). So the
 * drawn box and the rotation pivot are `scope.bounds`, and {@link scopePivot}
 * reads exactly that, deliberately.
 *
 * WHAT KEEPS THIS ALIVE IS `resizeScope`, which anchors and scales in this frame
 * so that `handle: 'e'` means the box's own east edge rather than the parent's.
 * Whether a resize SHOULD stay here now that the rotation has moved is an open
 * question — the measurement covered the selection box and the rotation pivot,
 * not the resize anchor — and a later task owns it. Until then the two gestures
 * genuinely measure different boxes, which is pinned by a test rather than left
 * to be discovered.
 *
 * The result is in FRAME coordinates, not parent coordinates. A caller that
 * needs a point of it back in parent space maps it through
 * `rotationAffine(scope.orientation)`; a caller that needs to act on the box —
 * a resize — stays in the frame and rotates its whole matrix back at the end.
 *
 * At `orientation === 0` both rotations collapse to the identity and this is
 * bit-for-bit the parent-space union, which is why no rotation-0 audit value can
 * tell the two boxes apart.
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
