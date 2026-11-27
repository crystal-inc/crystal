import type { SceneGraph } from '@repo/engine/scene';

/**
 * Streaming a large page into render-core: what the canvas shows first, the
 * rest over the following frames.
 *
 * A bulk delta used to encode every node of the page before the first frame
 * could paint, although a canvas opened on a 100k-node page shows a small part
 * of it. The bulk now carries the page ROOTS whose subtrees reach the visible
 * canvas (plus every root holding a component set, below), and the remaining
 * parts follow as ordinary incremental arrivals, a bounded number of nodes per
 * frame, nearest the current view first. Once the queue is empty the mirror
 * holds exactly what one complete bulk would have given it.
 *
 * The unit is a subtree whose parent is already on the wire — a page root at
 * first, attached to nothing but the root list, whose order the incremental
 * REORDER reconciles as roots arrive. A unit larger than one frame's budget
 * is sent as its node alone and its children become units in its place
 * (their parent's order reconciled the same way), so a page drawn as one tree
 * — an imported web page is a single root — streams like a page of many
 * roots instead of going out whole. Every component set goes with the first
 * batch, whole, together with the units on the way down to it (split as
 * usual), because an instance anywhere may reference its sources — its own
 * variant, a swap target, a nested instance's override — and the mirror must
 * hold a source before any instance drawing from it paints.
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

/** One unit a streamed frame emits: a whole subtree, or one node alone. */
export interface TakenSceneUnit {
  readonly id: string;
  /** False: the node alone, its children left as units of their own. */
  readonly whole: boolean;
}

/**
 * The deferred parts of a page, in effective order. A unit is a subtree whose
 * parent is already on the wire (a page root, at first). A unit too large for
 * one frame is sent as its node alone and its children take its place in the
 * queue, so a page drawn as one tree — an imported web page is a single root
 * — streams in the way a page of many roots does.
 */
export class DeferredSceneUnits {
  private order: string[] = [];
  /** Each deferred unit and the parent it was deferred under. */
  private readonly pending = new Map<string, string | null>();

  get size(): number {
    return this.pending.size;
  }

  has(id: string): boolean {
    return this.pending.has(id);
  }

  reset(rootIds: readonly string[]): void {
    this.order = [...rootIds];
    this.pending.clear();
    for (const id of rootIds) this.pending.set(id, null);
  }

  clear(): void {
    this.order = [];
    this.pending.clear();
  }

  /**
   * The deferred unit `id` lies in — itself or an ancestor — or `undefined`
   * when the walk up meets a node already on the wire first.
   */
  unitOf(
    graph: Pick<SceneGraph, 'getNode'>,
    id: string,
    onWire: (id: string) => boolean,
  ): string | undefined {
    const seen = new Set<string>();
    let current = graph.getNode(id);
    while (current !== undefined && !seen.has(current.id)) {
      // A unit that left the parent it was deferred under is no unit now.
      if (this.pending.get(current.id) === current.parentId) return current.id;
      if (onWire(current.id)) return undefined;
      seen.add(current.id);
      current =
        current.parentId === null ? undefined : graph.getNode(current.parentId);
    }
    return undefined;
  }

  /**
   * Take the units the next streamed frame emits: every node in `required`
   * with its whole subtree, and each unit on the way down to it (a unit too
   * large splits as usual), then the units near the view (`nearView` is asked again after each
   * split, as a split unit's children are units of their own), then the queue
   * in order, until about `nodesPerFrame` nodes. `all` takes everything whole.
   * `bulk`: the first delta of a page, which holds everything near the view
   * whatever its size, and nothing else.
   * A unit that left its parent (removed, or placed elsewhere) is dropped:
   * whatever of it still exists arrives with its new parent.
   */
  take(
    graph: Pick<SceneGraph, 'getNode' | 'getChildIds'>,
    required: Iterable<string>,
    nearView: () => Iterable<string>,
    all: boolean,
    nodesPerFrame: number,
    bulk = false,
  ): TakenSceneUnit[] {
    const taken: TakenSceneUnit[] = [];
    let nodes = 0;
    const takeOne = (id: string, whole: boolean, unsplit = false): void => {
      const parentId = this.pending.get(id);
      if (parentId === undefined) return;
      this.pending.delete(id);
      const node = graph.getNode(id);
      if (node === undefined || node.parentId !== parentId) return;
      const children = graph.getChildIds(id);
      const size = whole ? subtreeSize(graph, id) : 0;
      if (
        !whole ||
        (!unsplit && size > nodesPerFrame && children.length > 0)
      ) {
        taken.push({ id, whole: false });
        nodes += 1;
        const at = this.order.indexOf(id);
        this.order.splice(at + 1, 0, ...children);
        for (const child of children) this.pending.set(child, id);
        return;
      }
      taken.push({ id, whole: true });
      nodes += size;
    };
    const notOnWire = () => false;
    // A required unit never splits, even reached on the way to another.
    const requiredIds = new Set(required);
    for (const id of requiredIds) {
      // Each step takes one unit off the queue: a split adds only its children.
      for (
        let unit = this.unitOf(graph, id, notOnWire);
        unit !== undefined;
        unit = this.unitOf(graph, id, notOnWire)
      )
        takeOne(unit, true, requiredIds.has(unit));
    }
    if (all) {
      for (let i = 0; i < this.order.length; i += 1) {
        const id = this.order[i]!;
        const parentId = this.pending.get(id);
        if (parentId === undefined) continue;
        this.pending.delete(id);
        const node = graph.getNode(id);
        if (node !== undefined && node.parentId === parentId)
          taken.push({ id, whole: true });
      }
    } else {
      const full = () => !bulk && nodes >= nodesPerFrame;
      for (let round = 0; round < 1024 && !full(); round += 1) {
        const near = [...nearView()].filter((id) => this.pending.has(id));
        if (near.length === 0) break;
        for (const id of near) {
          if (full()) break;
          takeOne(id, true);
        }
      }
      if (!bulk)
        for (let i = 0; i < this.order.length && !full(); i += 1)
          takeOne(this.order[i]!, true);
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
