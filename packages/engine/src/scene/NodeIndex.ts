/**
 * Hierarchy index collaborator for `SceneGraph`. Owns the `byParent` index
 * (parent id → child id set) plus the two derived read caches — the
 * `getAllNodes()` snapshot and the per-parent sorted-children cache. It READS
 * the shadow map + the nodes Y.Map (both owned by `SceneGraph`) but is the sole
 * WRITER of `byParent` and both caches, so the split keeps writer-sets disjoint.
 *
 * The sorted child-id array is reference-stable until the parent's child set or
 * ordering changes (used by React `useSyncExternalStore` consumers).
 */

import * as Y from 'yjs';
import { PersistentOrderedMap } from '../collections/PersistentOrderedMap';
import { createCacheScope } from '@repo/shared';
import type { BaseNode } from '../nodes/types';
import { readHierarchyIndex } from './hierarchyPlacement';
import { compareIndices } from '../crdt/FractionalIndex';
import { getOrCreateSet } from '../utils/collection';

/** One child in its parent's sorted order, with the `sys:index` it sorted by. */
export interface ChildIndexEntry {
  readonly id: string;
  readonly index: string;
}

export class NodeIndex {
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly shadow: ReadonlyMap<string, BaseNode>;

  private readonly byParent = new Map<string | null, Set<string>>();
  private readonly cacheScope = createCacheScope();
  private readonly allNodesCache = this.cacheScope.slot<ReadonlyMap<
    string,
    BaseNode
  > | null>(null);
  private readonly sortedChildrenCache = this.cacheScope.map<
    string | null,
    readonly string[]
  >();
  /** Same owner, invalidation and capacity as `sortedChildrenCache`: one
   *  entry per parent with children, dropped by `invalidateSortedChildren`
   *  (structural or `sys:index` change) and on `dispose`. Holds the
   *  `sys:index` read while sorting, so ordered child entries need no second
   *  Y.Map read per child. */
  private readonly sortedEntriesCache = this.cacheScope.map<
    string | null,
    readonly ChildIndexEntry[]
  >();

  // Point-in-time sibling order for consumers retaining pre-edit geometry.
  // Only requested snapshots activate tracking. At most one pending entry
  // per live parent, and all previous versions belong solely to their readers.
  private readonly capturedOrder = this.cacheScope.slot<PersistentOrderedMap<
    string | null, readonly string[]
  > | null>(null);
  private readonly changedParents = this.cacheScope.set<string | null>();

  captureChildOrder(): ReadonlyMap<string | null, readonly string[]> {
    let order = this.capturedOrder.current;
    if (order === null) {
      order = PersistentOrderedMap.from(
        Array.from(this.byParent.keys(), (id) => [id, this.sortedChildIdsOf(id)] as const),
      );
    } else {
      for (const id of this.changedParents)
        order = order.withEntry(id, this.sortedChildIdsOf(id));
    }
    this.changedParents.clear();
    this.capturedOrder.current = order;
    return order;
  }

  constructor(
    yNodes: Y.Map<Y.Map<unknown>>,
    shadow: ReadonlyMap<string, BaseNode>,
  ) {
    this.yNodes = yNodes;
    this.shadow = shadow;
    this.byParent.set(null, new Set());
  }

  // --- Index maintenance ---

  indexAdd(nodeId: string, parentId: string | null): void {
    getOrCreateSet(this.byParent, parentId).add(nodeId);
  }

  indexRemove(nodeId: string, parentId: string | null): void {
    const set = this.byParent.get(parentId);
    if (!set) return;
    set.delete(nodeId);
    // Keep the root (null) set allocated — it's re-used on every new root
    // node; drop empty per-parent sets to avoid unbounded Map growth.
    if (set.size === 0 && parentId !== null) this.byParent.delete(parentId);
  }

  indexMove(nodeId: string, from: string | null, to: string | null): void {
    this.indexRemove(nodeId, from);
    this.indexAdd(nodeId, to);
  }

  /** Number of DIRECT children tracked under `parentId` (unsorted membership;
   *  used by the `removeComponent('children')` guard). */
  childSetSize(parentId: string | null): number {
    return this.byParent.get(parentId)?.size ?? 0;
  }

  // --- Reads ---

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    if (!this.allNodesCache.current) {
      this.allNodesCache.current = new Map(this.shadow);
    }
    return this.allNodesCache.current;
  }

  sortedChildIdsOf(parentId: string | null): readonly string[] {
    const cached = this.sortedChildrenCache.get(parentId);
    if (cached) return cached;
    const sorted = this.sortedChildEntriesOf(parentId).map(({ id }) => id);
    this.sortedChildrenCache.set(parentId, sorted);
    return sorted;
  }

  /**
   * Children of `parentId` in `(fractional index, id)` order, each with the
   * `sys:index` it was sorted by. Reference-stable until the parent's child
   * set or ordering changes, exactly like {@link sortedChildIdsOf}.
   */
  sortedChildEntriesOf(parentId: string | null): readonly ChildIndexEntry[] {
    const cached = this.sortedEntriesCache.get(parentId);
    if (cached) return cached;
    const set = this.byParent.get(parentId);
    if (!set || set.size === 0) {
      const empty: readonly ChildIndexEntry[] = [];
      this.sortedEntriesCache.set(parentId, empty);
      return empty;
    }
    // Pre-extract `sys:index` so the comparator doesn't re-read from Y.Map on
    // every pair — O(N) reads instead of O(N log N).
    const entries: Array<{ id: string; raw: string | undefined }> = [];
    for (const id of set) {
      entries.push({
        id,
        raw: readHierarchyIndex(this.yNodes.get(id)),
      });
    }
    entries.sort((a, b) => {
      const cmp = compareIndices(a.raw, b.raw);
      if (cmp !== 0) return cmp;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const sorted: readonly ChildIndexEntry[] = entries.map(({ id, raw }) => ({
      id,
      index: raw ?? '',
    }));
    this.sortedEntriesCache.set(parentId, sorted);
    return sorted;
  }

  /** How many indexed nodes hang from the root set. Equals the node count
   *  exactly when the parent links form a forest: a node on a cycle, or below
   *  one, has an ancestry that never reaches a root. Call-local stack only. */
  countReachableFromRoots(): number {
    const stack = [...(this.byParent.get(null) ?? [])];
    let count = 0;
    while (stack.length > 0) {
      const kids = this.byParent.get(stack.pop()!);
      count++;
      if (kids) for (const kid of kids) stack.push(kid);
    }
    return count;
  }

  collectDescendants(id: string): string[] {
    const out: string[] = [];
    const walk = (nid: string) => {
      const kids = this.byParent.get(nid);
      if (!kids) return;
      for (const kid of kids) {
        out.push(kid);
        walk(kid);
      }
    };
    walk(id);
    return out;
  }

  // --- Cache invalidation (observer phase 1b) ---

  invalidateAllNodes(): void {
    this.allNodesCache.current = null;
  }

  invalidateSortedChildren(parentId: string | null): void {
    this.sortedChildrenCache.delete(parentId);
    this.sortedEntriesCache.delete(parentId);
    if (this.capturedOrder.current !== null) {
      if (this.byParent.has(parentId)) this.changedParents.add(parentId);
      else {
        this.changedParents.delete(parentId);
        this.capturedOrder.current = this.capturedOrder.current.without(parentId);
      }
    }
  }

  dispose(): void {
    this.byParent.clear();
    this.cacheScope.dispose();
  }
}
