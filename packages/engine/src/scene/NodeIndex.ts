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
import { createCacheScope } from '@repo/shared';
import type { SceneNodeSnapshot } from '../nodes/types';
import { SYS_INDEX } from './keys';
import { compareIndices } from '../crdt/FractionalIndex';
import { getOrCreateSet } from '../utils/collection';
import { ReadonlyMapView } from '../utils/ReadonlyMapView';

// Input-independent result: retain no empty or departed parent IDs in a cache.
const EMPTY_CHILD_IDS: readonly string[] = Object.freeze([]);

export class NodeIndex {
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly shadow: ReadonlyMap<string, SceneNodeSnapshot>;

  private readonly byParent = new Map<string | null, Set<string>>();
  private readonly cacheScope = createCacheScope();
  private readonly allNodesCache = this.cacheScope.slot<ReadonlyMap<
    string,
    SceneNodeSnapshot
  > | null>(null);
  private readonly sortedChildrenCache = this.cacheScope.map<
    string | null,
    { readonly ids: readonly string[]; readonly safeForAllocation: boolean }
  >();

  constructor(
    yNodes: Y.Map<Y.Map<unknown>>,
    shadow: ReadonlyMap<string, SceneNodeSnapshot>,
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

  getAllNodes(): ReadonlyMap<string, SceneNodeSnapshot> {
    if (!this.allNodesCache.current) {
      this.allNodesCache.current = new ReadonlyMapView(new Map(this.shadow));
    }
    return this.allNodesCache.current;
  }

  sortedChildIdsOf(parentId: string | null): readonly string[] {
    const cached = this.sortedChildrenCache.get(parentId);
    if (cached) return cached.ids;
    const set = this.byParent.get(parentId);
    if (!set || set.size === 0) return EMPTY_CHILD_IDS;
    // Pre-extract `[id, sys:index]` tuples so the comparator doesn't
    // re-read from Y.Map on every pair — O(N) reads instead of O(N log N).
    const entries: Array<readonly [string, string | undefined]> = [];
    let safeForAllocation = true;
    for (const id of set) {
      const sysIndex = this.yNodes.get(id)?.get(SYS_INDEX) as
        | string
        | undefined;
      safeForAllocation =
        safeForAllocation && id !== '' && typeof sysIndex === 'string';
      entries.push([id, sysIndex]);
    }
    entries.sort((a, b) => {
      const cmp = compareIndices(a[1], b[1]);
      if (cmp !== 0) return cmp;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const sorted = Object.freeze(entries.map(([id]) => id));
    this.sortedChildrenCache.set(parentId, { ids: sorted, safeForAllocation });
    return sorted;
  }

  /** Computed during the existing sorted snapshot read, invalidated with it.
   * Non-string cells use coercive live-bucket ordering, and an empty node ID
   * is ambiguous to the scalar index-neighbour lookup. Both keep live buckets. */
  canReuseSiblingOrderForAllocation(parentId: string | null): boolean {
    const ids = this.sortedChildIdsOf(parentId);
    return (
      ids.length === 0 ||
      this.sortedChildrenCache.get(parentId)!.safeForAllocation
    );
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
  }

  dispose(): void {
    this.byParent.clear();
    this.cacheScope.dispose();
  }
}
