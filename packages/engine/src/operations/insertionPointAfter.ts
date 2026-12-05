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
  // Each parent's child order is read once per plan, and the planned anchors
  // are counted in a Fenwick tree: planning n copies under one parent is
  // O(n log n), not one child-list scan and one copy per copy.
  const parents = new Map<string | null, ParentPlan>();
  return anchorIds.map((anchorId) => {
    const anchor = graph.getNodeLive(anchorId);
    if (!anchor) return null;
    const parentId = anchor.parentId;
    let plan = parents.get(parentId);
    if (!plan) {
      plan = parentPlan(graph.getChildIds(parentId));
      parents.set(parentId, plan);
    }
    const position = plan.positions.get(anchorId);
    if (position === undefined) return null;
    // An earlier insertion after an anchor at or before this one now sits
    // before this anchor's slot; one after a later anchor does not.
    const shift = plannedAtOrBefore(plan.planned, position);
    addPlanned(plan.planned, position);
    return { parentId, index: position + 1 + shift };
  });
}

/** One parent's child positions and the anchors already planned in it. */
interface ParentPlan {
  readonly positions: ReadonlyMap<string, number>;
  /** Fenwick tree over positions: how many planned anchors sit at each. */
  readonly planned: Int32Array;
}

function parentPlan(childIds: readonly string[]): ParentPlan {
  const positions = new Map<string, number>();
  childIds.forEach((id, position) => {
    if (!positions.has(id)) positions.set(id, position);
  });
  return { positions, planned: new Int32Array(childIds.length + 1) };
}

function addPlanned(tree: Int32Array, position: number): void {
  for (let i = position + 1; i < tree.length; i += i & -i) tree[i]! += 1;
}

function plannedAtOrBefore(tree: Int32Array, position: number): number {
  let count = 0;
  for (let i = position + 1; i > 0; i -= i & -i) count += tree[i]!;
  return count;
}

/** Where ONE new node lands directly after `anchorId`; see `insertionPointsAfter`. */
export function insertionPointAfter(
  graph: Pick<SceneGraphLike, 'getNodeLive' | 'getChildIds'>,
  anchorId: string,
): InsertionPoint | null {
  return insertionPointsAfter(graph, [anchorId])[0] ?? null;
}
