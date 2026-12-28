/**
 * Hierarchy index collaborator for `SceneGraph`. Owns the `byParent` index
 * (parent id → child id set) plus the two derived read caches: the
 * `getAllNodes()` snapshot and the per-parent sorted-children cache. It READS
 * the shadow map + the nodes Y.Map (both owned by `SceneGraph`) but is the sole
 * WRITER of `byParent` and both caches, so the split keeps writer-sets disjoint.
 *
 * The sorted child-id array is reference-stable until the parent's child set or
 * ordering changes (used by React `useSyncExternalStore` consumers).
 */

import * as Y from 'yjs';
import { visitSceneHierarchy } from './visitSceneHierarchy';
import { PersistentOrderedMap } from '../collections/PersistentOrderedMap';
import { createCacheScope } from '@repo/shared';
import type { BaseNode } from '../nodes/types';
import { readHierarchyIndex } from './hierarchyPlacement';
import { getOrCreateSet } from '../utils/collection';
import { LayeredMap } from '../collections/LayeredMap';
import type { SceneShadow } from './SceneShadow';
import {
  mergeChildEntries,
  sortChildEntries,
  type ChildOrderEntry,
} from './childOrder';

/** One child in its parent's sorted order, with the `sys:index` it sorted by
 *  (`''` when the node stores none; it then sorts last). */
export type ChildIndexEntry = ChildOrderEntry;

/** What one published batch changed, as both graphs' observers collect it. */
export interface NodeIndexBatch {
  readonly parentsAffected: ReadonlySet<string | null>;
  readonly parentsWithReorder: ReadonlySet<string | null>;
  /** Nodes whose parent link or sibling index was written. */
  readonly parentChanges: ReadonlySet<string>;
}

/** A layered snapshot is copied whole once its changes exceed the larger of
 *  these: a small floor, and one sixteenth of the scene. */
const MIN_LAYERED_CHANGES = 1024;
const LAYERED_CHANGES_DIVISOR = 16;
const EMPTY_CHILDREN: readonly string[] = [];
const EMPTY_ENTRIES: readonly ChildIndexEntry[] = [];

export class NodeIndex {
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly shadow: SceneShadow;

  private readonly byParent = new Map<string | null, Set<string>>();
  private readonly cacheScope = createCacheScope();
  private readonly allNodesCache = this.cacheScope.slot<ReadonlyMap<
    string,
    BaseNode
  > | null>(null);
  /** The last snapshot handed out; the base the next one is layered on. Same
   *  owner and lifetime as `allNodesCache`, one entry. */
  private readonly publishedNodes = this.cacheScope.slot<ReadonlyMap<
    string,
    BaseNode
  > | null>(null);
  private readonly sortedChildrenCache = this.cacheScope.map<
    string | null,
    readonly string[]
  >();
  /** Same owner and capacity as `sortedChildrenCache`: one entry per parent
   *  read, dropped when the parent loses its last child and on `dispose`.
   *  Holds the `sys:index` each child sorted by, and stays the base the next
   *  order is merged from, so unchanged children are never read or re-sorted. */
  private readonly sortedEntriesCache = this.cacheScope.map<
    string | null,
    readonly ChildIndexEntry[]
  >();
  /** Children of a cached parent whose membership or index changed since its
   *  entries were derived; recorded only while the parent has entries. */
  private readonly changedChildren = this.cacheScope.map<
    string | null,
    Set<string>
  >();

  // Point-in-time sibling order for consumers retaining pre-edit geometry.
  // Only requested snapshots activate tracking. At most one pending entry
  // per live parent, and all previous versions belong solely to their readers.
  private readonly capturedOrder = this.cacheScope.slot<PersistentOrderedMap<
    string | null,
    readonly string[]
  > | null>(null);
  private readonly changedParents = this.cacheScope.set<string | null>();

  captureChildOrder(): ReadonlyMap<string | null, readonly string[]> {
    let order = this.capturedOrder.current;
    if (order === null) {
      order = PersistentOrderedMap.from(
        Array.from(
          this.byParent.keys(),
          (id) => [id, this.sortedChildIdsOf(id)] as const,
        ),
      );
    } else {
      for (const id of this.changedParents)
        order = order.withEntry(id, this.sortedChildIdsOf(id));
    }
    this.changedParents.clear();
    this.capturedOrder.current = order;
    return order;
  }

  constructor(yNodes: Y.Map<Y.Map<unknown>>, shadow: SceneShadow) {
    this.yNodes = yNodes;
    this.shadow = shadow;
    this.byParent.set(null, new Set());
  }

  // --- Index maintenance ---

  indexAdd(nodeId: string, parentId: string | null): void {
    getOrCreateSet(this.byParent, parentId).add(nodeId);
    this.markChildChanged(nodeId, parentId);
  }

  indexRemove(nodeId: string, parentId: string | null): void {
    const set = this.byParent.get(parentId);
    if (!set) return;
    set.delete(nodeId);
    this.markChildChanged(nodeId, parentId);
    // Keep the root (null) set allocated. It's re-used on every new root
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

  /** The DIRECT children tracked under `parentId`, unsorted. */
  childSetOf(parentId: string | null): Iterable<string> {
    return this.byParent.get(parentId) ?? EMPTY_CHILDREN;
  }

  // --- Reads ---

  /**
   * Immutable snapshot of the shadow, reference-stable until the next batch.
   * After a batch it is the previous snapshot plus the ids the shadow wrote,
   * so an edit costs its own nodes; it is copied whole only once the layered
   * changes outgrow a fraction of the scene.
   */
  getAllNodes(): ReadonlyMap<string, BaseNode> {
    const cached = this.allNodesCache.current;
    if (cached) return cached;
    const writes = this.shadow.takeWrites();
    const previous = this.publishedNodes.current;
    const limit = Math.max(
      MIN_LAYERED_CHANGES,
      Math.floor(this.shadow.size / LAYERED_CHANGES_DIVISOR),
    );
    let next: ReadonlyMap<string, BaseNode> | null = null;
    if (previous && writes?.size === 0) next = previous;
    else if (previous && writes) {
      const layered = LayeredMap.over(previous);
      for (const [id, moved] of writes) {
        const node = this.shadow.get(id);
        if (moved) layered.delete(id);
        if (node) layered.set(id, node);
      }
      if (layered.changeCount <= limit) next = layered;
    }
    next ??= new Map(this.shadow);
    this.publishedNodes.current = next;
    this.allNodesCache.current = next;
    this.shadow.track(limit);
    return next;
  }

  sortedChildIdsOf(parentId: string | null): readonly string[] {
    const entries = this.sortedChildEntriesOf(parentId);
    if (entries.length === 0) return EMPTY_CHILDREN;
    const cached = this.sortedChildrenCache.get(parentId);
    if (cached) return cached;
    const sorted = entries.map(({ id }) => id);
    this.sortedChildrenCache.set(parentId, sorted);
    return sorted;
  }

  /**
   * Children of `parentId` in `(fractional index, id)` order, each with the
   * `sys:index` it was sorted by. Reference-stable until the parent's child
   * set or ordering changes, exactly like {@link sortedChildIdsOf}. After a
   * change only the changed children are read and placed.
   */
  sortedChildEntriesOf(parentId: string | null): readonly ChildIndexEntry[] {
    // A traversal asks even leaves for children. There is no parent set to
    // invalidate for these reads when the leaf is later removed.
    const members = this.byParent.get(parentId);
    if (!members) return EMPTY_ENTRIES;
    const cached = this.sortedEntriesCache.get(parentId);
    if (cached) {
      const changed = this.changedChildren.get(parentId);
      if (!changed) return cached;
      this.changedChildren.delete(parentId);
      const additions: ChildIndexEntry[] = [];
      for (const id of changed) {
        if (members.has(id)) additions.push(this.entryOf(id));
      }
      const next = mergeChildEntries(cached, changed, additions);
      if (next !== cached) {
        this.sortedEntriesCache.set(parentId, next);
        this.sortedChildrenCache.delete(parentId);
      }
      return next;
    }
    const entries: ChildIndexEntry[] = [];
    for (const id of members) entries.push(this.entryOf(id));
    const sorted = sortChildEntries(entries);
    this.sortedEntriesCache.set(parentId, sorted);
    this.sortedChildrenCache.delete(parentId);
    return sorted;
  }

  private entryOf(id: string): ChildIndexEntry {
    return { id, index: readHierarchyIndex(this.yNodes.get(id)) ?? '' };
  }

  private markChildChanged(nodeId: string, parentId: string | null): void {
    const base = this.sortedEntriesCache.get(parentId);
    if (!base) return;
    const changed = getOrCreateSet(this.changedChildren, parentId);
    changed.add(nodeId);
    const live = this.byParent.get(parentId);
    if (!live || changed.size <= 2 * (base.length + live.size)) return;
    // A cached parent can go unread across many insert/remove pairs. Only
    // removals from the base and edits to live children can affect the merge.
    // Wait for twice that bound so the scan is amortized across changes.
    const pending = new Set<string>();
    for (const { id } of base) if (changed.has(id)) pending.add(id);
    for (const id of live) if (changed.has(id)) pending.add(id);
    this.changedChildren.set(parentId, pending);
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
    visitSceneHierarchy(this.byParent.get(id) ?? [], (childId) => {
      out.push(childId);
      return this.byParent.get(childId);
    });
    return out;
  }

  // --- Cache invalidation (observer phase 1b) ---

  /** Publish one observer batch: membership changes were recorded as they
   *  were indexed; a sibling-index write is recorded here, under the node's
   *  effective parent. */
  invalidateBatch(batch: NodeIndexBatch): void {
    this.invalidateAllNodes();
    for (const id of batch.parentChanges) {
      const node = this.shadow.get(id);
      if (node) this.markChildChanged(id, node.parentId ?? null);
    }
    for (const pid of batch.parentsAffected) this.invalidateSortedChildren(pid);
    for (const pid of batch.parentsWithReorder)
      this.invalidateSortedChildren(pid);
  }

  invalidateAllNodes(): void {
    this.allNodesCache.current = null;
  }

  private invalidateSortedChildren(parentId: string | null): void {
    const live = this.byParent.has(parentId);
    if (!live) {
      this.sortedChildrenCache.delete(parentId);
      this.sortedEntriesCache.delete(parentId);
      this.changedChildren.delete(parentId);
    }
    if (this.capturedOrder.current !== null) {
      if (live) this.changedParents.add(parentId);
      else {
        this.changedParents.delete(parentId);
        this.capturedOrder.current =
          this.capturedOrder.current.without(parentId);
      }
    }
  }

  dispose(): void {
    this.byParent.clear();
    this.cacheScope.dispose();
  }
}
