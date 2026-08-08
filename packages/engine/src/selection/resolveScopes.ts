import { boundsFromPoints, nodeWorldAffine, IDENTITY_AFFINE } from '../geometry';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { getSelectionBehavior } from './behavior';
import { memberCorners } from './memberCorners';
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
 * the gesture starts: the result is an immutable snapshot, and every later stage
 * measures against it rather than against the members it is in the middle of
 * moving — see {@link Scope} for why re-reading mid-drag would make a gesture
 * chase its own output. It also keeps the gesture off mid-transaction reads:
 * `SceneGraph` rebuilds its shadow AFTER a transaction, so a read taken during
 * one can still report pre-gesture state.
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
    // Nothing rides along unless a gesture asks for it — `carrySubtrees` is
    // where that question is answered, and it is answered after the split.
    carried: [],
    parentWorld:
      bucket.parentId === null
        ? IDENTITY_AFFINE
        : nodeWorldAffine(graph, bucket.parentId),
    bounds: boundsFromPoints(bucket.members.flatMap(memberCorners)),
    orientation: commonOrientation(bucket.members, behavior.orientationEpsilonDeg),
  }));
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
