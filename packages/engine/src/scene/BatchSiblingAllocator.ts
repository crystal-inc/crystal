/**
 * Fractional-index allocator collaborator for `SceneGraph`. Owns the
 * `sys:index` computation for a node being inserted/moved plus the
 * per-outer-transaction sibling cache that keeps that computation O(1) amortized
 * during a batched bulk insert. Sole writer of `nestedTxDepth` +
 * `batchSiblingsTx` + `batchSiblingsCache`; READS the nodes Y.Map and the shared
 * `NodeIndex` (for the non-nested fast path).
 */

import * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
import { SYS_INDEX } from './keys';
import type { BaseNode } from '../nodes/types';
import { indexAfter, indexBetween } from '../crdt/FractionalIndex';
import type { NodeIndex } from './NodeIndex';

interface SiblingEntry {
  readonly id: string;
  sysIndex: string;
  live: boolean;
}

function compareEntries(left: SiblingEntry, right: SiblingEntry): number {
  return left.sysIndex < right.sysIndex
    ? -1
    : left.sysIndex > right.sysIndex
      ? 1
      : 0;
}

/** Transaction-local ordered bucket. Removals leave bounded holes so moving
 * every sibling doesn't repeatedly scan and shift the same array. */
class SiblingBucket {
  private entries: SiblingEntry[] = [];
  private readonly byId = new Map<string, SiblingEntry>();

  get size(): number {
    return this.byId.size;
  }

  get last(): SiblingEntry | undefined {
    return this.entries[this.entries.length - 1];
  }

  at(index: number): SiblingEntry | undefined {
    this.compact();
    return this.entries[index];
  }

  append(id: string, sysIndex: string): void {
    this.drop(id);
    const entry = { id, sysIndex, live: true };
    this.entries.push(entry);
    this.byId.set(id, entry);
  }

  insert(id: string, sysIndex: string): void {
    this.drop(id);
    if (!this.last || this.last.sysIndex < sysIndex) {
      this.append(id, sysIndex);
      return;
    }
    this.compact();
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.entries[mid]!.sysIndex < sysIndex) lo = mid + 1;
      else hi = mid;
    }
    const entry = { id, sysIndex, live: true };
    this.entries.splice(lo, 0, entry);
    this.byId.set(id, entry);
  }

  drop(id: string): void {
    const entry = this.byId.get(id);
    if (!entry) return;
    this.byId.delete(id);
    entry.live = false;
    while (this.last?.live === false) this.entries.pop();
    // Bound holes even if a long transaction repeatedly moves the same ID.
    if (this.entries.length > 2 * this.size + 64) this.compact();
  }

  sort(readIndex?: (id: string) => string): void {
    this.compact();
    if (readIndex) {
      for (const entry of this.entries) entry.sysIndex = readIndex(entry.id);
    }
    this.entries.sort(compareEntries);
  }

  clear(): void {
    this.entries.length = 0;
    this.byId.clear();
  }

  private compact(): void {
    if (this.entries.length !== this.size) {
      this.entries = this.entries.filter((entry) => entry.live);
    }
  }
}

export class BatchSiblingAllocator {
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly nodeIndex: NodeIndex;
  declare private readonly canReadPublishedIndex: () => boolean;
  private readonly readLiveNodes: () => ReadonlyMap<string, BaseNode>;

  /** Depth counter for addNode/moveNode calls that entered while a Yjs
   *  transaction was already active (i.e. nested inside a `batchUpdate`,
   *  `atomic`, or any other outer transact). When > 0, the shadow
   *  index may be stale relative to prior writes in the same batch, so
   *  `computeIndexAt` must scan live `yNodes` instead. Cleared by the same
   *  helper that increments it (`runNested`). */
  private nestedTxDepth = 0;

  private readonly cacheScope = createCacheScope();

  /** One live scan seeds ALL parent groups on first use in a transaction.
   *  Seeding each parent separately makes a nested import quadratic even when
   *  every parent has only a handful of children. Mutators maintain the groups
   *  incrementally; only an explicit reorder needs its own group refreshed.
   *  Owner: this allocator; valid for one Yjs transaction. Each bucket retains
   *  at most 2 * live siblings + 64 entries. Observer clear and terminal
   *  dispose reset its array and membership index together. */
  private readonly batchSiblingsTx = this.cacheScope.slot<unknown>(null);
  private readonly batchSiblingsCache = this.cacheScope.map<
    string | null,
    SiblingBucket
  >();
  private readonly reorderedParents = this.cacheScope.set<string>();

  constructor(
    ydoc: Y.Doc,
    yNodes: Y.Map<Y.Map<unknown>>,
    nodeIndex: NodeIndex,
    canReadPublishedIndex: () => boolean,
    readLiveNodes: () => ReadonlyMap<string, BaseNode>,
  ) {
    this.canReadPublishedIndex = canReadPublishedIndex;
    this.ydoc = ydoc;
    this.yNodes = yNodes;
    this.nodeIndex = nodeIndex;
    this.readLiveNodes = readLiveNodes;
    // The one owner scope clears every bucket's nested index before releasing
    // the parent map. No cache registrations accumulate per transaction.
    this.cacheScope.own(() => {
      for (const bucket of this.batchSiblingsCache.values()) bucket.clear();
    });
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
    // Published siblings also remain authoritative inside an exclusive batch
    // whose preceding writes have not changed any node metadata. Avoid seeding
    // and maintaining all sibling buckets for transform-then-wrap operations.
    // Slow path: nested inside a `batchUpdate` / external `doc.atomic`
    // the shadow misses prior writes in the same batch — scan `yNodes`
    // directly so consecutive moves to the same parent don't collide on
    // `sys:index` (the canonical case: `wrapInContainer` moving N pre-
    // sorted ids into a freshly added wrapper).
    if (
      this.nestedTxDepth === 0 ||
      (!this.isLive() && this.canUsePublishedSiblingOrder(parentId))
    ) {
      const siblings = this.nodeIndex.sortedChildIdsOf(parentId);
      if (
        siblings.length === 0 ||
        index === undefined ||
        index >= siblings.length
      ) {
        const lastId = siblings[siblings.length - 1];
        const last = lastId
          ? (this.yNodes.get(lastId)?.get(SYS_INDEX) as string | undefined)
          : undefined;
        return indexAfter(last ?? null);
      }
      const prevId = siblings[index - 1];
      const nextId = siblings[index];
      const prev = prevId
        ? (this.yNodes.get(prevId)?.get(SYS_INDEX) as string | undefined)
        : undefined;
      const next = nextId
        ? (this.yNodes.get(nextId)?.get(SYS_INDEX) as string | undefined)
        : undefined;
      return indexBetween(prev ?? null, next ?? null);
    }

    const siblings = this.batchSiblingsOf(parentId);
    if (siblings.size === 0 || index === undefined || index >= siblings.size) {
      return indexAfter(siblings.last?.sysIndex ?? null);
    }
    return indexBetween(
      siblings.at(index - 1)?.sysIndex ?? null,
      siblings.at(index)?.sysIndex ?? null,
    );
  }

  /** No cached admission: raw writes and queued publications must be checked
   * again at each allocation before consulting the published parent index. */
  private canUsePublishedSiblingOrder(parentId: string | null): boolean {
    const tx = this.ydoc._transaction;
    if (
      !tx ||
      !this.canReadPublishedIndex() ||
      this.ydoc._transactionCleanups.length !== 1 ||
      this.ydoc._transactionCleanups[0] !== tx
    )
      return false;
    const changes: ReadonlyMap<object, ReadonlySet<string | null>> = tx.changed;
    if (changes.has(this.yNodes)) return false;
    for (const keys of changes.values()) {
      for (const key of keys) {
        if (typeof key === 'string' && key.startsWith('sys:')) return false;
      }
    }
    // Invalid ordering cells and empty IDs retain the live bucket path.
    return this.nodeIndex.canReuseSiblingOrderForAllocation(parentId);
  }

  /** Sorted siblings reflecting prior writes in this same transaction. */
  private batchSiblingsOf(parentId: string | null): SiblingBucket {
    if (this.batchSiblingsTx.current !== this.ydoc._transaction) {
      this.cacheScope.clear();
      this.batchSiblingsTx.current = this.ydoc._transaction;
      for (const [id, node] of this.readLiveNodes()) {
        const parent = node.parentId;
        let siblings = this.batchSiblingsCache.get(parent);
        if (!siblings) {
          siblings = new SiblingBucket();
          this.batchSiblingsCache.set(parent, siblings);
        }
        siblings.append(id, this.yNodes.get(id)!.get(SYS_INDEX) as string);
      }
      for (const siblings of this.batchSiblingsCache.values()) siblings.sort();
    }
    let list = this.batchSiblingsCache.get(parentId);
    if (!list) {
      list = new SiblingBucket();
      this.batchSiblingsCache.set(parentId, list);
    }
    if (parentId !== null && this.reorderedParents.delete(parentId)) {
      list.sort((id) => this.yNodes.get(id)!.get(SYS_INDEX) as string);
    }
    return list;
  }

  /** True when the batch sibling cache belongs to the CURRENT transaction —
   *  the mutator hooks below only maintain a live cache; with no cache (or a
   *  stale one from a previous batch) they no-op and the next
   *  `batchSiblingsOf` re-seeds from live `yNodes`. */
  private isLive(): boolean {
    return (
      this.batchSiblingsTx.current === this.ydoc._transaction &&
      this.ydoc._transaction != null
    );
  }

  /** Record `id`'s freshly-written `sys:index` under `parentId` in the batch
   *  sibling cache (sorted insert; appends — the bulk-import case — hit the
   *  O(1) push fast path). Also establishes groups for parents created after
   *  the initial scan. Invalidated reorders are re-read on next allocation. */
  record(parentId: string | null, id: string, sysIndex: string): void {
    if (!this.isLive()) return;
    let list = this.batchSiblingsCache.get(parentId);
    if (!list) {
      list = new SiblingBucket();
      this.batchSiblingsCache.set(parentId, list);
    }
    if (parentId !== null && this.reorderedParents.has(parentId)) {
      list.append(id, sysIndex);
    } else {
      list.insert(id, sysIndex);
    }
  }

  /** Drop also checks destination membership: a raw Yjs parent write may
   * have left a stale entry there within this transaction. */
  drop(parentId: string | null, id: string): void {
    if (this.isLive()) this.batchSiblingsCache.get(parentId)?.drop(id);
  }

  /** A reorder rewrites the parent's sys:index chain. Keep membership, but
   *  refresh the group's ordering before the next nested allocation. */
  invalidateForReorder(parentId: string): void {
    if (this.isLive()) {
      this.reorderedParents.add(parentId);
    }
  }

  /** A batch cache is useful only until its Yjs transaction is observed. */
  clear(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}
