import { getRotatedCornersWorld, type Point } from '../geometry';
import type { ScopeMember } from './types';

/**
 * A member's four corners, in the parent's local space.
 *
 * THE ONE outline derivation in this module. `resolveScopes` unions these points
 * to measure a scope in parent space, and `resizeScope` unions the same points
 * in a turned frame on the one path that has no published box to read; a second
 * derivation would be a second place for a skewed or mirrored member to be
 * measured differently, and the two answers would only disagree on the shapes
 * nobody checks by hand.
 *
 * `getRotatedCornersWorld` is named for its usual caller but is pure box maths:
 * it returns corners in whichever space `x`/`y` are expressed in, here the
 * parent's. It has no `flipHorizontal` parameter, so the reflection is dropped
 * inside it — which is sound rather than lossy, because the reflection is about
 * the box's own centre and therefore permutes the corner SET without moving any
 * of it. The enclosing box is identical either way.
 */
export function memberCorners(member: ScopeMember): Point[] {
  const { x, y, width, height, rotation, skew } = member.transform;
  return getRotatedCornersWorld(x, y, width, height, rotation, skew ?? 0);
}
