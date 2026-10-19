import type { SceneGraphLike } from '../scene/SceneGraphLike';

/** Where one new node is written: a parent and a position in its child order. */
export interface InsertionPoint {
  readonly parentId: string | null;
  /** Position in the parent's child order at the moment of the write. */
  readonly index: number;
}

/**
 * Where each of a batch of new nodes lands so it sits DIRECTLY AFTER its
 * anchor in the anchor's parent: one step above it in z-order and, inside an
 * auto layout parent, the next item in the flow.
 *
 * The plan is read from `graph` as it is now and is valid for writing the new
 * nodes IN THE GIVEN ORDER, each through `addNode(node, parentId, index)`, with
 * no other sibling writes in between. Inserting one node shifts every later
 * sibling, so an index accounts for each earlier planned insertion that lands
 * before it. Several nodes anchored on the same node keep their given order
 * after it.
 *
 * Reads are live, so an anchor written earlier in the same open write batch
 * (the previous item of a paste) is found. An anchor missing from the graph
 * has no point (`null`).
 */
export function insertionPointsAfter(
  graph: Pick<SceneGraphLike, 'getNodeLive' | 'getChildIds'>,
  anchorIds: readonly string[],
): (InsertionPoint | null)[] {
  /** Original positions of the anchors already planned, per parent. */
  const planned = new Map<string | null, number[]>();
  return anchorIds.map((anchorId) => {
    const anchor = graph.getNodeLive(anchorId);
    if (!anchor) return null;
    const parentId = anchor.parentId;
    const position = graph.getChildIds(parentId).indexOf(anchorId);
    if (position < 0) return null;
    const earlier = planned.get(parentId) ?? [];
    // An earlier insertion after an anchor at or before this one now sits
    // before this anchor's slot; one after a later anchor does not.
    const shift = earlier.filter((p) => p <= position).length;
    planned.set(parentId, [...earlier, position]);
    return { parentId, index: position + 1 + shift };
  });
}

/** Where ONE new node lands directly after `anchorId`; see `insertionPointsAfter`. */
export function insertionPointAfter(
  graph: Pick<SceneGraphLike, 'getNodeLive' | 'getChildIds'>,
  anchorId: string,
): InsertionPoint | null {
  return insertionPointsAfter(graph, [anchorId])[0] ?? null;
}
