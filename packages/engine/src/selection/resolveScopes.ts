import {
  boundsFromPoints,
  getRotatedCornersWorld,
  nodeWorldAffine,
  IDENTITY_AFFINE,
  type Point,
} from '../geometry';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getSelectionBehavior } from './behavior';
import type { Scope, ScopeMember } from './types';

/** Members accumulated for one scope, before it is measured. */
interface ScopeBucket {
  readonly parentId: string | null;
  readonly members: ScopeMember[];
}

/**
 * Split a selection into scopes — groups sharing a parent.
 *
 * THE ONLY function in the pipeline that touches the graph. Call it ONCE, when
 * the gesture starts: the result is an immutable snapshot, which is what keeps
 * `bounds` — and therefore the pivot taken from its centre — from drifting
 * while the pointer is down. It also keeps the gesture off mid-transaction
 * reads: `SceneGraph` rebuilds its shadow AFTER a transaction, so a read taken
 * during one can still report pre-gesture state.
 *
 * Scope order follows the parent's first appearance in `ids` — deterministic.
 * Ids absent from the graph are skipped.
 */
export function resolveScopes(
  ids: readonly string[],
  graph: SceneGraphLike,
): readonly Scope[] {
  const behavior = getSelectionBehavior();
  const buckets = new Map<string | null, ScopeBucket>();

  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    // 'element' gives every member its own scope, so the key has to be unique
    // per member — the node's own id.
    const key = behavior.scopeBy === 'element' ? id : node.parentId;
    // Snapshot: a copy, never a reference into graph-owned state.
    const member: ScopeMember = {
      id,
      transform: { ...node.components.transform },
    };
    const bucket = buckets.get(key);
    if (bucket) bucket.members.push(member);
    else buckets.set(key, { parentId: node.parentId, members: [member] });
  }

  return [...buckets.values()].map((bucket) => ({
    parentId: bucket.parentId,
    members: bucket.members,
    parentWorld:
      bucket.parentId === null
        ? IDENTITY_AFFINE
        : nodeWorldAffine(graph, bucket.parentId),
    bounds: boundsFromPoints(bucket.members.flatMap(memberCorners)),
    orientation: commonOrientation(bucket.members, behavior.orientationEpsilonDeg),
  }));
}

/**
 * A member's four corners, in the parent's local space.
 *
 * `getRotatedCornersWorld` is named for its usual caller but is pure box maths:
 * it returns corners in whichever space `x`/`y` are expressed in, here the
 * parent's. `flipHorizontal` is deliberately not passed — the reflection is
 * about the box's own centre, so it permutes the corner SET without moving it,
 * and the enclosing box is identical either way.
 *
 * Exported because `scopePivot` measures the SAME union in a different frame. A
 * second derivation of a member's outline is a second place for a skewed or
 * mirrored member to be measured differently, and the two answers would only
 * disagree on the shapes nobody tests by hand.
 */
export function memberCorners(member: ScopeMember): Point[] {
  const { x, y, width, height, rotation, skew } = member.transform;
  return getRotatedCornersWorld(x, y, width, height, rotation, skew ?? 0);
}

/** The members' shared rotation, or 0 when they differ. Compared with a
 *  tolerance because rotations come out of floating-point maths. */
function commonOrientation(
  members: readonly ScopeMember[],
  epsilonDeg: number,
): number {
  const first = members[0]!.transform.rotation;
  for (const member of members) {
    if (Math.abs(member.transform.rotation - first) > epsilonDeg) return 0;
  }
  return first;
}
