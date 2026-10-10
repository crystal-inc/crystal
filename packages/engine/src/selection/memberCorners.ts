import {
  extendAffineBoxEnvelope,
  getRotatedCornersWorld,
  transformAffine,
  type Bounds,
  type Point,
} from '../geometry';
import type { ScopeMember } from './types';

/**
 * A member's four corners, in the parent's local space.
 *
 * `boundsOfMembers` unions the same canonical affine corner mappings directly;
 * it does not need to allocate the points returned to outline consumers here.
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

/** Union the canonical corners using one envelope per scope. */
export function boundsOfMembers(members: readonly ScopeMember[]): Bounds {
  const envelope = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  for (const member of members) {
    const { x, y, width, height, rotation, skew } = member.transform;
    extendAffineBoxEnvelope(
      envelope,
      transformAffine({ x, y, width, height, rotation, skew: skew ?? 0 }),
      width,
      height,
    );
  }
  const { minX, minY, maxX, maxY } = envelope;
  if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
