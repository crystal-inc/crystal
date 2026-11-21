/**
 * Fractional-index allocator collaborator for `SceneGraph`. Owns the
 * `sys:index` computation for a node being inserted/moved plus the
 * per-outer-transaction sibling cache that keeps that computation O(1) amortized
 * during a batched bulk insert. Sole writer of `nestedTxDepth` +
 * `batchSiblingsTx` + `batchSiblingsCache`; READS the nodes Y.Map and the shared
 * `NodeIndex` (for the non-nested fast path).
 */

import type * as Y from 'yjs';
import { createCacheScope } from '@repo/shared';
import { readHierarchyIndex } from './hierarchyPlacement';
import { indexAfter, indexBetween } from '../crdt/FractionalIndex';
import type { NodeIndex } from './NodeIndex';
import {
  compareChildEntries,
  insertChildEntry,
  sortChildEntries,
  type ChildOrderEntry,
} from './childOrder';

/** A parent's sibling group in the open transaction. `shared` while it is
 *  still the committed index's own array, copied on its first write. */
interface SiblingGroup {
  entries: ChildOrderEntry[];
  shared: boolean;
}

export class BatchSiblingAllocator {
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly nodeIndex: NodeIndex;
  /** Identity of the open scene transaction, `null` outside one. */
  private readonly openTransaction: () => object | null;
  /** Effective parent of every live node, in store order, including earlier
   *  writes in the open transaction. */
  private readonly readLiveParents: () => ReadonlyMap<string, string | null>;
  /** True while the open transaction has written no hierarchy yet and the
   *  committed index is exact — then a parent's committed children ARE its
   *  live children. */
  private readonly committedIsLive: () => boolean;

  /** Depth counter for addNode/moveNode calls that entered while a Yjs
   *  transaction was already active (i.e. nested inside a `batchUpdate`,
   *  `atomic`, or any other outer transact). When > 0, the shadow
   *  index may be stale relative to prior writes in the same batch, so
   *  `computeIndexAt` must scan live `yNodes` instead. Cleared by the same
   *  helper that increments it (`runNested`). */
  private nestedTxDepth = 0;

  private readonly cacheScope = createCacheScope();

  /** Sibling groups of the open transaction, seeded one of two ways.
   *
   *  LAZILY, when the cache is first used before the transaction wrote any
   *  hierarchy: each parent's group IS the committed index's sorted entries
   *  until its first write copies the array (no per-child allocation), so a
   *  single reparent in a large scene costs the children of the parents it
   *  writes rather than a scan of every node. Every later write reaches the
   *  cache through `record` / `drop`, which seed the group they touch.
   *
   *  By ONE live scan of all parents otherwise (the transaction already moved
   *  something, or the committed index is not exact). Seeding each parent
   *  separately from the live store would make a nested import quadratic.
   *  Mutators maintain the groups incrementally; only an explicit reorder
   *  needs its own group refreshed. */
  private readonly batchSiblingsTx = this.cacheScope.slot<unknown>(null);
  private readonly lazySeeding = this.cacheScope.slot(false);
  private readonly batchSiblingsCache = this.cacheScope.map<
    string | null,
    SiblingGroup
  >();
  private readonly reorderedParents = this.cacheScope.set<string>();

  constructor(
    yNodes: Y.Map<Y.Map<unknown>>,
    nodeIndex: NodeIndex,
    openTransaction: () => object | null,
    readLiveParents: () => ReadonlyMap<string, string | null>,
    committedIsLive: () => boolean = () => false,
  ) {
    this.yNodes = yNodes;
    this.nodeIndex = nodeIndex;
    this.openTransaction = openTransaction;
    this.readLiveParents = readLiveParents;
    this.committedIsLive = committedIsLive;
  }

  /** The group of `parentId`, seeded from the committed index on first touch
   *  while seeding lazily; `undefined` when it has no group yet otherwise. */
  private groupOf(parentId: string | null): SiblingGroup | undefined {
    let group = this.batchSiblingsCache.get(parentId);
    if (!group && this.lazySeeding.current) {
      group = {
        // Never written while shared: `writableGroupOf` copies it first.
        entries: this.nodeIndex.sortedChildEntriesOf(
          parentId,
        ) as ChildOrderEntry[],
        shared: true,
      };
      this.batchSiblingsCache.set(parentId, group);
    }
    return group;
  }

  private writableGroupOf(parentId: string | null): ChildOrderEntry[] {
    let group = this.groupOf(parentId);
    if (!group) {
      group = { entries: [], shared: false };
      this.batchSiblingsCache.set(parentId, group);
    } else if (group.shared) {
      group.entries = group.entries.slice();
      group.shared = false;
    }
    return group.entries;
  }

  /**
   * Run `fn` after checking whether a transaction was already open — if
   * so, increment `nestedTxDepth` for its duration so `computeIndexAt`
   * knows to bypass the shadow (which won't rebuild until the outer
   * transact commits). For lone ops (no transaction open at entry), `fn`
   * runs without touching the depth and shadow reads stay on the fast path.
   */
  runNested(fn: () => void): void {
    const nested = this.openTransaction() !== null;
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
      if (
        siblings.length === 0 ||
        index === undefined ||
        index >= siblings.length
      ) {
        const lastId = siblings[siblings.length - 1];
        const last = lastId
          ? readHierarchyIndex(this.yNodes.get(lastId))
          : undefined;
        return indexAfter(last ?? null);
      }
      const prevId = siblings[index - 1];
      const nextId = siblings[index];
      const prev = prevId
        ? readHierarchyIndex(this.yNodes.get(prevId))
        : undefined;
      const next = nextId
        ? readHierarchyIndex(this.yNodes.get(nextId))
        : undefined;
      return indexBetween(prev ?? null, next ?? null);
    }

    const siblings = this.batchSiblingsOf(parentId);

    if (
      siblings.length === 0 ||
      index === undefined ||
      index >= siblings.length
    ) {
      const last = siblings[siblings.length - 1]?.index;
      return indexAfter(last || null);
    }
    const prev = siblings[index - 1]?.index;
    const next = siblings[index]?.index;
    return indexBetween(prev || null, next || null);
  }

  /** Sorted siblings reflecting prior writes in this same transaction. */
  private batchSiblingsOf(
    parentId: string | null,
  ): readonly ChildOrderEntry[] {
    const transaction = this.openTransaction();
    if (
      this.batchSiblingsTx.current !== transaction &&
      this.committedIsLive()
    ) {
      this.cacheScope.clear();
      this.batchSiblingsTx.current = transaction;
      this.lazySeeding.current = true;
    }
    if (this.batchSiblingsTx.current !== transaction) {
      this.cacheScope.clear();
      this.batchSiblingsTx.current = transaction;
      for (const [id, parent] of this.readLiveParents()) {
        let group = this.batchSiblingsCache.get(parent);
        if (!group) {
          group = { entries: [], shared: false };
          this.batchSiblingsCache.set(parent, group);
        }
        group.entries.push({
          id,
          index: readHierarchyIndex(this.yNodes.get(id)) ?? '',
        });
      }
      for (const group of this.batchSiblingsCache.values())
        sortChildEntries(group.entries);
    }
    if (parentId !== null && this.reorderedParents.delete(parentId)) {
      // Membership is maintained by record/drop even after invalidation. Only
      // this group's ordering changed, so refresh its entries without scanning
      // every other parent in the scene.
      const list = this.writableGroupOf(parentId);
      for (let i = 0; i < list.length; i++) {
        const { id } = list[i]!;
        list[i] = { id, index: readHierarchyIndex(this.yNodes.get(id)) ?? '' };
      }
      sortChildEntries(list);
      return list;
    }
    return this.groupOf(parentId)?.entries ?? this.writableGroupOf(parentId);
  }

  /** True when the batch sibling cache belongs to the CURRENT transaction —
   *  the mutator hooks below only maintain a live cache; with no cache (or a
   *  stale one from a previous batch) they no-op and the next
   *  `batchSiblingsOf` re-seeds from live `yNodes`. */
  private isLive(): boolean {
    const transaction = this.openTransaction();
    return (
      transaction !== null && this.batchSiblingsTx.current === transaction
    );
  }

  /** Record `id`'s freshly-written `sys:index` under `parentId` in the batch
   *  sibling cache (sorted insert; appends — the bulk-import case — hit the
   *  O(1) push fast path). Also establishes groups for parents created after
   *  the initial scan. Invalidated reorders are re-read on next allocation. */
  record(parentId: string | null, id: string, sysIndex: string): void {
    if (!this.isLive()) return;
    const list = this.writableGroupOf(parentId);
    const entry = { id, index: sysIndex };
    if (
      (parentId !== null && this.reorderedParents.has(parentId)) ||
      list.length === 0 ||
      compareChildEntries(list[list.length - 1]!, entry) < 0
    ) {
      list.push(entry);
      return;
    }
    insertChildEntry(list, entry);
  }

  /** Drop `id` from `parentId`'s batch sibling cache entry (a removal or the
   *  source side of a move). No-op when the cache isn't live/seeded. */
  drop(parentId: string | null, id: string): void {
    if (!this.isLive()) return;
    const group = this.groupOf(parentId);
    if (!group) return;
    const at = group.entries.findIndex((e) => e.id === id);
    if (at >= 0) this.writableGroupOf(parentId).splice(at, 1);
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
