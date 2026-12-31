/**
 * Subscription collaborator for `SceneGraph`. Owns node, node-group, children,
 * structure and all listeners and runs observer phase 5, `fanOut`,
 * through the shared `safeCall`/`safeEmit` dispatch so one throwing subscriber
 * can't break the batch. Reads into the shadow / sorted-children live via
 * injected accessors so this stays free of the graph's other state slices.
 */

import type { BaseNode } from '../nodes/types';
import type {
  NodeListener,
  ChildrenListener,
  StructureListener,
  AllListener,
  CausalAllListener,
  SceneGraphBatchInfo,
  SceneGraphCausalBatchInfo,
} from './SceneGraph';
import type { ObserverBatch } from './observerBatch';
import { getOrCreateSet } from '../utils/collection';
import { safeCall, safeEmit } from '../crdt/observerDispatch';

export class SubscriptionHub {
  private readonly nodeListeners = new Map<string, Set<NodeListener>>();
  private readonly childrenListeners = new Map<
    string | null,
    Set<ChildrenListener>
  >();
  private readonly structureListeners = new Set<StructureListener>();
  private readonly allListeners = new Set<AllListener>();
  private readonly nodeGroupListeners = new Set<{
    readonly ids: ReadonlySet<string>;
    readonly listener: () => void;
  }>();

  subscribeNode(nodeId: string, cb: NodeListener): () => void {
    const set = getOrCreateSet(this.nodeListeners, nodeId);
    set.add(cb);
    return () => set.delete(cb);
  }

  subscribeChildren(parentId: string | null, cb: ChildrenListener): () => void {
    const set = getOrCreateSet(this.childrenListeners, parentId);
    set.add(cb);
    return () => set.delete(cb);
  }

  subscribeStructure(cb: StructureListener): () => void {
    this.structureListeners.add(cb);
    return () => this.structureListeners.delete(cb);
  }

  private readonly causalListeners = new Set<CausalAllListener>();

  hasCausalListeners(): boolean {
    return this.causalListeners.size > 0;
  }

  subscribeAll(
    cb: AllListener | CausalAllListener,
    options?: { readonly causal: true },
  ): () => void {
    if (options?.causal) {
      const listener = cb as CausalAllListener;
      this.causalListeners.add(listener);
      return () => this.causalListeners.delete(listener);
    }
    const listener = cb as AllListener;
    this.allListeners.add(listener);
    return () => this.allListeners.delete(listener);
  }

  /** One snapshot invalidation for a set of nodes in a completed graph batch. */
  subscribeNodes(ids: Iterable<string>, listener: () => void): () => void {
    const subscription = { ids: new Set(ids), listener };
    if (subscription.ids.size === 0) return () => {};
    this.nodeGroupListeners.add(subscription);
    return () => {
      this.nodeGroupListeners.delete(subscription);
    };
  }

  /** Phase 3: fan out to subscribers. `dirty` is the batch's per-batch dirty
   *  set; `getNode` / `getChildIds` read the (already-rebuilt) shadow + sorted
   *  children the batch produced. */
  fanOut(
    batch: ObserverBatch,
    dirty: ReadonlySet<string>,
    getNode: (id: string) => BaseNode | undefined,
    getChildIds: (parentId: string | null) => readonly string[],
    hasStructural = true,
    causal?: Pick<SceneGraphCausalBatchInfo, 'source' | 'facts' | 'partOf'>,
  ): void {
    for (const id of dirty) {
      const subs = this.nodeListeners.get(id);
      if (subs) {
        const node = getNode(id);
        safeEmit(subs, node, `[SceneGraph] node subscriber failed for ${id}`);
      }
    }

    for (const pid of batch.parentsAffected) {
      const subs = this.childrenListeners.get(pid);
      if (subs) {
        const ids = getChildIds(pid);
        safeEmit(
          subs,
          ids,
          `[SceneGraph] children subscriber failed for parent ${pid}`,
        );
      }
    }

    for (const { ids, listener } of [...this.nodeGroupListeners]) {
      const candidates = dirty.size < ids.size ? dirty : ids;
      const membership = candidates === dirty ? ids : dirty;
      for (const id of candidates) {
        if (!membership.has(id)) continue;
        safeCall('[SceneGraph] node-group subscriber failed', listener);
        break;
      }
    }

    if (hasStructural) {
      const addedIds: string[] = [];
      const removedIds: string[] = [];
      for (const [id, { op }] of batch.nodeChanges) {
        if (op === 'added' || op === 'recreated') addedIds.push(id);
        if (op === 'removed' || op === 'recreated') removedIds.push(id);
      }
      if (addedIds.length || removedIds.length) {
        safeEmit(
          this.structureListeners,
          { added: addedIds, removed: removedIds },
          '[SceneGraph] structure subscriber failed',
        );
      }
    }

    if (causal) {
      const info: SceneGraphCausalBatchInfo = {
        transformOnly: batch.transformOnly,
        parentsAffected: batch.parentsAffected,
        ...causal,
      };
      for (const listener of [...this.causalListeners])
        safeCall('[SceneGraph] causal subscriber failed', () =>
          listener(dirty, info),
        );
    }
    if (this.allListeners.size === 0) return;
    const info: SceneGraphBatchInfo = {
      transformOnly: batch.transformOnly,
      parentsAffected: batch.parentsAffected,
    };
    for (const listener of [...this.allListeners]) {
      safeCall('[SceneGraph] all-subscriber failed', () =>
        listener(dirty, info),
      );
    }
  }

  clear(): void {
    this.nodeListeners.clear();
    this.childrenListeners.clear();
    this.structureListeners.clear();
    this.allListeners.clear();
    this.causalListeners.clear();
    this.nodeGroupListeners.clear();
  }
}
