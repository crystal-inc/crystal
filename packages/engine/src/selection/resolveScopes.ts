import type { BaseNode } from '../nodes';
import { nodeWorldAffine, IDENTITY_AFFINE } from '../geometry';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import { boundsOfMembers } from './memberCorners';
import { SELECTION_ORIENTATION_EPSILON_DEG } from './measured';
import type { Scope, ScopeMember } from './types';

/** Immediate-parent grouping shared by selection gestures and structural commands. */
export function groupSelectionByParent(
  ids: readonly string[],
  graph: SceneGraphLike,
): readonly {
  readonly parentId: string | null;
  readonly ids: readonly string[];
}[] {
  return collectByParent(ids, graph, (id) => id).map(
    ({ parentId, members }) => ({ parentId, ids: members }),
  );
}

/** Capture each member from the very read that determined its parent. */
function collectByParent<T>(
  ids: readonly string[],
  graph: SceneGraphLike,
  capture: (id: string, node: BaseNode) => T,
) {
  const groups = new Map<
    string | null,
    { parentId: string | null; members: T[] }
  >();
  for (const id of ids) {
    const node = graph.getNode(id);
    if (!node) continue;
    const group = groups.get(node.parentId);
    const member = capture(id, node);
    if (group) group.members.push(member);
    else
      groups.set(node.parentId, { parentId: node.parentId, members: [member] });
  }
  return [...groups.values()];
}

/**
 * Split a selection into scopes: groups sharing a parent.
 *
 * THE ONLY function in the pipeline that touches the graph. Call it ONCE, when
 * the gesture starts: the result is an immutable snapshot, and every later stage
 * measures against it rather than against the members it is in the middle of
 * moving; see {@link Scope} for why re-reading mid-drag would make a gesture
 * chase its own output. It also keeps the gesture off mid-transaction reads:
 * `SceneGraph` rebuilds its shadow AFTER a transaction, so a read taken during
 * one can still report pre-gesture state.
 *
 * Scope order follows the parent's first appearance in `ids`: deterministic.
 * Ids absent from the graph are skipped.
 */
export function resolveScopes(
  ids: readonly string[],
  graph: SceneGraphLike,
): readonly Scope[] {
  const buckets = collectByParent(ids, graph, (id, node) => ({
    id,
    transform: { ...node.components.transform },
  }));

  return buckets.map((bucket) => ({
    parentId: bucket.parentId,
    members: bucket.members,
    // Nothing rides along unless a gesture asks for it: `carrySubtrees` is
    // where that question is answered, and it is answered after the split.
    carried: [],
    parentWorld:
      bucket.parentId === null
        ? IDENTITY_AFFINE
        : nodeWorldAffine(graph, bucket.parentId),
    bounds: boundsOfMembers(bucket.members),
    orientation: commonOrientation(
      bucket.members,
      SELECTION_ORIENTATION_EPSILON_DEG,
    ),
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
