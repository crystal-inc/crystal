import type { SceneGraph } from '@repo/engine/scene';

/**
 * Streaming a large page into render-core: what the canvas shows first, the
 * rest over the following frames.
 *
 * A bulk delta used to encode every node of the page before the first frame
 * could paint, although a canvas opened on a 100k-node page shows a small part
 * of it. The bulk now carries the page ROOTS whose subtrees reach the visible
 * canvas (plus every root holding a component set, below), and the remaining
 * roots follow as ordinary incremental arrivals, a bounded number of nodes per
 * frame, nearest the current view first. Once the queue is empty the mirror
 * holds exactly what one complete bulk would have given it.
 *
 * The unit is a page root because a root's subtree is self-contained on the
 * wire: it is attached to nothing already in the mirror but the root list,
 * whose order the incremental REORDER reconciles as the roots arrive. Every
 * root holding a component set goes with the first batch, because an instance
 * anywhere may reference its sources — its own variant, a swap target, a
 * nested instance's override — and the mirror must hold a source before any
 * instance drawing from it paints.
 */

/**
 * Ids of nodes near the visible canvas (their painted bounds meet it), or
 * `null` when no view is known — then nothing is deferred.
 */
export type SceneStreamFocus = () => Iterable<string> | null;

/**
 * Nodes one streamed frame encodes after the first. Also the smallest page
 * that streams at all: a page no larger than one streamed frame goes out in
 * one bulk, as it always did.
 */
export const SCENE_STREAM_NODES_PER_FRAME = 2500;
/** What one streamed frame may spend encoding arrivals, in milliseconds. */
export const SCENE_STREAM_FRAME_BUDGET_MS = 8;
/** The first streamed frame's portion, before any frame has been timed. */
export const SCENE_STREAM_FIRST_PORTION = 256;
/** A streamed frame always advances by at least this many nodes. */
export const SCENE_STREAM_MIN_PORTION = 64;

/** Resolve the page root a node belongs to (its own id for a root). */
export function createRootResolver(
  graph: Pick<SceneGraph, 'getNode'>,
): (id: string) => string | undefined {
  const memo = new Map<string, string>();
  return (id) => {
    const path: string[] = [];
    let current = graph.getNode(id);
    let root: string | undefined;
    while (current !== undefined) {
      const known = memo.get(current.id);
      if (known !== undefined) {
        root = known;
        break;
      }
      path.push(current.id);
      if (current.parentId === null) {
        root = current.id;
        break;
      }
      // The graph projects hierarchy as a rooted forest; a guard all the same.
      if (path.length > 10_000) return undefined;
      current = graph.getNode(current.parentId);
    }
    if (root !== undefined) for (const visited of path) memo.set(visited, root);
    return root;
  };
}

/** The deferred page roots, in effective root order. */
export class DeferredSceneRoots {
  private order: string[] = [];
  private readonly pending = new Set<string>();

  get size(): number {
    return this.pending.size;
  }

  has(rootId: string): boolean {
    return this.pending.has(rootId);
  }

  reset(rootIds: readonly string[]): void {
    this.order = [...rootIds];
    this.pending.clear();
    for (const id of rootIds) this.pending.add(id);
  }

  clear(): void {
    this.order = [];
    this.pending.clear();
  }

  /**
   * Take the roots the next streamed frame emits: every root in `required`
   * first, then those near the view, then the queue in order, until about
   * `nodesPerFrame` nodes. `all` takes everything.
   * Roots that left the root list (removed, or placed under another node)
   * are dropped: whatever of them still exists arrives with its new root.
   */
  take(
    graph: Pick<SceneGraph, 'getNode' | 'getChildIds'>,
    required: ReadonlySet<string>,
    nearView: Iterable<string>,
    all: boolean,
    nodesPerFrame: number,
  ): string[] {
    const taken: string[] = [];
    let nodes = 0;
    const takeOne = (id: string): void => {
      if (!this.pending.delete(id)) return;
      const node = graph.getNode(id);
      if (node === undefined || node.parentId !== null) return;
      taken.push(id);
      nodes += subtreeSize(graph, id);
    };
    for (const id of required) takeOne(id);
    if (all) {
      for (const id of this.order) takeOne(id);
    } else {
      for (const id of nearView) {
        if (nodes >= nodesPerFrame) break;
        takeOne(id);
      }
      for (const id of this.order) {
        if (nodes >= nodesPerFrame) break;
        takeOne(id);
      }
    }
    this.order = this.order.filter((id) => this.pending.has(id));
    return taken;
  }
}

function subtreeSize(
  graph: Pick<SceneGraph, 'getChildIds'>,
  rootId: string,
): number {
  let count = 0;
  const stack = [rootId];
  while (stack.length > 0) {
    count += 1;
    for (const child of graph.getChildIds(stack.pop()!)) stack.push(child);
  }
  return count;
}
