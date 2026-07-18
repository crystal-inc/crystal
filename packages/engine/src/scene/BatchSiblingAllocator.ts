/**
 * Fractional-index allocator collaborator for `SceneGraph`. Owns the
 * `sys:index` computation for a node being inserted/moved plus the
 * per-outer-transaction sibling cache that keeps that computation O(1) amortized
 * during a batched bulk insert. Sole writer of `nestedTxDepth` +
 * `batchSiblingsTx` + `batchSiblingsCache`; READS the nodes Y.Map and the shared
 * `NodeIndex` (for the non-nested fast path).
 */

import * as Y from 'yjs';
import { SYS_INDEX, SYS_PARENT_ID } from './keys';
import { indexAfter, indexBetween } from '../crdt/FractionalIndex';
import type { NodeIndex } from './NodeIndex';

export class BatchSiblingAllocator {
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly nodeIndex: NodeIndex;

  /** Depth counter for addNode/moveNode calls that entered while a Yjs
   *  transaction was already active (i.e. nested inside a `batchUpdate`,
   *  `atomic`, or any other outer transact). When > 0, the shadow
   *  index may be stale relative to prior writes in the same batch, so
   *  `computeIndexAt` must scan live `yNodes` instead. Cleared by the same
   *  helper that increments it (`runNested`). */
  private nestedTxDepth = 0;

  /** Per-OUTER-TRANSACTION sibling cache for `computeIndexAt`'s nested path.
   *  Keyed by the live Yjs transaction's identity (`ydoc._transaction`): the
   *  first nested `computeIndexAt` in a batch seeds a parent's entry with ONE
   *  O(all nodes) scan, and the mutators that change `sys:parentId`/`sys:index`
   *  during the batch (`addNode`, `moveNode`, `removeNode`, `removeNodeOnly`,
   *  `reorderChildren`) keep it in lockstep incrementally. Without this, every
   *  nested `addNode` re-scanned and re-sorted ALL of `yNodes` — O(n²·log n)
   *  for a batched bulk insert (a 10k append took >30s; the flat-100k bench
   *  scene never finished). A new outer transaction invalidates by identity. */
  private batchSiblingsTx: unknown = null;
  private batchSiblingsCache = new Map<string | null, { id: string; sysIndex: string }[]>();

  constructor(ydoc: Y.Doc, yNodes: Y.Map<Y.Map<unknown>>, nodeIndex: NodeIndex) {
    this.ydoc = ydoc;
    this.yNodes = yNodes;
    this.nodeIndex = nodeIndex;
  }

  /**
   * Run `fn` after checking whether a Yjs transaction was already active —
   * if so, increment `nestedTxDepth` for its duration so `computeIndexAt`
   * knows to bypass the shadow (which won't rebuild until the outer
   * transact commits). For lone ops (`_transaction` was null at entry),
   * `fn` runs without touching the depth and shadow reads stay on the
   * fast path.
   */
  runNested(fn: () => void): void {
    const nested = this.ydoc._transaction != null;
    if (nested) this.nestedTxDepth++;
    try {
      fn();
    } finally {
      if (nested) this.nestedTxDepth--;
    }
  }

  computeIndexAt(parentId: string | null, index: number | undefined): string {
    // Fast path: outside any outer transaction the shadow reflects the
    // pre-op state, which is exactly the input we want for one append.
    // Slow path: nested inside a `batchUpdate` / external `doc.atomic`
    // the shadow misses prior writes in the same batch — scan `yNodes`
    // directly so consecutive moves to the same parent don't collide on
    // `sys:index` (the canonical case: `wrapInContainer` moving N pre-
    // sorted ids into a freshly added wrapper).
    if (this.nestedTxDepth === 0) {
      const siblings = this.nodeIndex.sortedChildIdsOf(parentId);
      if (siblings.length === 0 || index === undefined || index >= siblings.length) {
        const lastId = siblings[siblings.length - 1];
        const last = lastId ? (this.yNodes.get(lastId)?.get(SYS_INDEX) as string | undefined) : undefined;
        return indexAfter(last ?? null);
      }
      const prevId = siblings[index - 1];
      const nextId = siblings[index];
      const prev = prevId ? (this.yNodes.get(prevId)?.get(SYS_INDEX) as string | undefined) : undefined;
      const next = nextId ? (this.yNodes.get(nextId)?.get(SYS_INDEX) as string | undefined) : undefined;
      return indexBetween(prev ?? null, next ?? null);
    }

    const siblings = this.batchSiblingsOf(parentId);

    if (siblings.length === 0 || index === undefined || index >= siblings.length) {
      const last = siblings[siblings.length - 1]?.sysIndex;
      return indexAfter(last ?? null);
    }
    const prev = siblings[index - 1]?.sysIndex;
    const next = siblings[index]?.sysIndex;
    return indexBetween(prev ?? null, next ?? null);
  }

  /** The live sibling list of `parentId` DURING the current outer transaction,
   *  sorted by `sys:index` — seeded with one full `yNodes` scan on first use
   *  per (transaction, parent), then maintained incrementally by the sys-index
   *  mutators (see `batchSiblingsTx`). Equivalent to the old per-call scan of
   *  live `yNodes`, minus the quadratic re-scan-and-sort per insert. */
  private batchSiblingsOf(parentId: string | null): { id: string; sysIndex: string }[] {
    if (this.batchSiblingsTx !== this.ydoc._transaction) {
      this.batchSiblingsTx = this.ydoc._transaction;
      this.batchSiblingsCache = new Map();
    }
    let list = this.batchSiblingsCache.get(parentId);
    if (!list) {
      list = [];
      for (const [id, yNode] of this.yNodes) {
        if (yNode.get(SYS_PARENT_ID) === parentId) {
          list.push({ id, sysIndex: yNode.get(SYS_INDEX) as string });
        }
      }
      list.sort((a, b) => (a.sysIndex < b.sysIndex ? -1 : a.sysIndex > b.sysIndex ? 1 : 0));
      this.batchSiblingsCache.set(parentId, list);
    }
    return list;
  }

  /** True when the batch sibling cache belongs to the CURRENT transaction —
   *  the mutator hooks below only maintain a live cache; with no cache (or a
   *  stale one from a previous batch) they no-op and the next
   *  `batchSiblingsOf` re-seeds from live `yNodes`. */
  private isLive(): boolean {
    return this.batchSiblingsTx === this.ydoc._transaction && this.ydoc._transaction != null;
  }

  /** Record `id`'s freshly-written `sys:index` under `parentId` in the batch
   *  sibling cache (sorted insert; appends — the bulk-import case — hit the
   *  O(1) push fast path). No-op when the cache isn't live or the parent
   *  hasn't been seeded (the next seed scan will see the live write). */
  record(parentId: string | null, id: string, sysIndex: string): void {
    if (!this.isLive()) return;
    const list = this.batchSiblingsCache.get(parentId);
    if (!list) return;
    if (list.length === 0 || list[list.length - 1]!.sysIndex < sysIndex) {
      list.push({ id, sysIndex });
      return;
    }
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.sysIndex < sysIndex) lo = mid + 1;
      else hi = mid;
    }
    list.splice(lo, 0, { id, sysIndex });
  }

  /** Drop `id` from `parentId`'s batch sibling cache entry (a removal or the
   *  source side of a move). No-op when the cache isn't live/seeded. */
  drop(parentId: string | null, id: string): void {
    if (!this.isLive()) return;
    const list = this.batchSiblingsCache.get(parentId);
    if (!list) return;
    const at = list.findIndex((e) => e.id === id);
    if (at >= 0) list.splice(at, 1);
  }

  /** A reorder rewrites the parent's whole sys:index chain — drop the batch
   *  sibling cache entry so a later nested `computeIndexAt` re-seeds from the
   *  live (rewritten) state instead of the stale snapshot. */
  invalidateForReorder(parentId: string): void {
    if (this.isLive()) this.batchSiblingsCache.delete(parentId);
  }
}
