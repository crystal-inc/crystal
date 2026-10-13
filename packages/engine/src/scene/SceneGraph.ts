import {
  copyWriteFacts,
  type SceneGraphTransactionSource,
  type SceneGraphWriteFact,
} from './observerBatch';
/**
 * Yjs-backed SceneGraph adapter. Public API matches the prior
 * `@repo/engine/scene/SceneGraph` closely so consumers (renderer, hooks)
 * don't see the switch.
 *
 * Backing store: `ydoc.getMap<Y.Map<unknown>>(nodesMapName)` — one Y.Map per
 * node with prefixed keys (§3.4). POJO shadow cache (§4.3) keyed by node id
 * with structural sharing across component slots (§4.3.1).
 *
 * This class is the FACADE + observer-pipeline orchestrator: the public API,
 * the `shadow` read mirror, and the five-phase `observeDeep` pipeline. Each
 * state-slice concern is delegated to a collaborator with a disjoint writer-set:
 *
 *   - `NodeIndex`               — `byParent` index + getAllNodes / sorted-children caches
 *   - `BatchSiblingAllocator`   — `sys:index` allocation + batch sibling cache
 *   - `RecentChanges`           — dirty-id accumulators + the drain-order contract
 *   - `SubscriptionHub`         — subscriber sets + phase-5 fan-out
 *   - `nodeWrites` / `collectionItems` / `observerBatch` (pure modules)
 *
 * Observer pipeline (§4.5): single `observeDeep` on the nodes map; phase-1
 * rebuild shadows and byParent index; phase-2 fire lifecycle hooks; phase-3
 * fan out to subscribers. `isNotifying` guards against synchronous
 * re-entrant writes from hooks.
 */

import * as Y from 'yjs';
import type {
  BaseNode,
  NodeComponents,
  OptionalComponentKey,
} from '../nodes/types';
import type {
  AddNodeOptions,
  CollectionKey,
  CollectionItem,
  UpdateComponentOptions,
  SceneGraphCausalSubscription,
} from './SceneGraphLike';
import type { NodeLifecycleHooks } from './NodeLifecycleHooks';
import { transact } from '../crdt/transact';
import { rebuildShadow } from './shadow';
import { affectsHierarchy, projectParentLinks } from './hierarchyProjection';
import {
  buildNodeYMap,
  clearComponent,
  populateNestedYTypes,
  writeComponentPartial,
} from './nodeWrites';
import { scanEvents, type ObserverBatch } from './observerBatch';
import {
  clearCollectionItemField as clearCollectionItemFieldIn,
  findCollectionItemIndex as findCollectionItemIndexIn,
  insertCollectionItem as insertCollectionItemIn,
  readCollectionItem,
  removeCollectionItem as removeCollectionItemIn,
  replaceCollectionItems as replaceCollectionItemsIn,
  updateCollectionItem as updateCollectionItemIn,
} from './collectionItems';
import { NodeIndex } from './NodeIndex';
import { BatchSiblingAllocator } from './BatchSiblingAllocator';
import { RecentChanges } from './RecentChanges';
import { SubscriptionHub } from './SubscriptionHub';
import {
  COMPONENT_PROPERTIES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
} from './keys';
import { compareIndices, indexAfter } from '../crdt/FractionalIndex';
import { IS_DEV } from '../utils/env';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import { assertNever } from '../utils/assert';
import { safeCall } from '../crdt/observerDispatch';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

export type NodeListener = (node: BaseNode | undefined) => void;
export type ChildrenListener = (childIds: readonly string[]) => void;
export type StructureListener = (change: {
  added: string[];
  removed: string[];
}) => void;
export interface SceneGraphBatchInfo {
  /** No structure or component other than transform changed in this batch. */
  readonly transformOnly: boolean;
}
export interface SceneGraphCausalBatchInfo extends SceneGraphBatchInfo {
  readonly source: SceneGraphTransactionSource;
  readonly facts: readonly SceneGraphWriteFact[];
}
export type CausalAllListener = (
  dirtyIds: ReadonlySet<string>,
  batch: SceneGraphCausalBatchInfo,
) => void;
export type AllListener = (
  dirtyIds: ReadonlySet<string>,
  batch: SceneGraphBatchInfo,
) => void;

export class SceneGraph implements SceneGraphCausalSubscription {
  private readonly debugId = devTraceId('scene-graph');
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;

  private readonly shadow = new Map<string, BaseNode>();
  private readonly removedShadows = new Map<string, BaseNode>();

  // Collaborators (one state-slice each; disjoint writer-sets).
  private readonly nodeIndex: NodeIndex;
  private readonly batchSiblings: BatchSiblingAllocator;
  private readonly recentChanges = new RecentChanges();
  private readonly subscriptions = new SubscriptionHub();

  private versionCounter = 0;
  private structuralCounter = 0;
  private isNotifying = false;
  private destroyed = false;
  // Derived hierarchy index state, refreshed at hydration/observer boundaries.
  private hasProjectedParentLinks = false;
  // Mutation work flag: unsafe links require reseeding transaction siblings.
  private batchNeedsProjectedSiblings = false;

  private hooks?: NodeLifecycleHooks;
  private readonly observerCallback: (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ) => void;

  constructor(ydoc: Y.Doc, yNodes: Y.Map<Y.Map<unknown>>, origin: unknown) {
    this.ydoc = ydoc;
    this.yNodes = yNodes;
    this.origin = origin;
    this.nodeIndex = new NodeIndex(yNodes, this.shadow);
    this.batchSiblings = new BatchSiblingAllocator(
      ydoc,
      yNodes,
      this.nodeIndex,
      () => this.readLiveNodes(),
    );
    devTrace('scene-graph.created', () => ({
      graphId: this.debugId,
      graph: devTraceObjectId(this, 'graph'),
      initialYNodeCount: yNodes.size,
    }));

    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      if (!node) continue;
      this.shadow.set(id, node);
    }
    const parents = projectParentLinks(this.shadow);
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId) this.hasProjectedParentLinks = true;
      if (node.parentId !== parentId)
        this.shadow.set(id, { ...node, parentId });
      this.nodeIndex.indexAdd(id, parentId);
    }

    // Stored as a bound field so `destroy()` can detach it via unobserveDeep.
    this.observerCallback = (events, transaction) =>
      this.handleObserver(events, transaction);
    this.yNodes.observeDeep(this.observerCallback);
  }

  /** Detach the Yjs observer and clear all listeners, shadows, and caches.
   *  Call when the owning page is removed so the SceneGraph can be GC'd. */
  destroy(): void {
    this.destroyed = true;
    this.yNodes.unobserveDeep(this.observerCallback);
    this.subscriptions.clear();
    this.shadow.clear();
    this.nodeIndex.dispose();
    this.batchSiblings.dispose();
    this.removedShadows.clear();
    this.hooks = undefined;
  }

  // --- Lifecycle hooks ---

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  // --- Reads ---

  getNode(id: string): BaseNode | undefined {
    if (this.requiresLiveTransactionRead()) {
      return this.getNodeLive(id);
    }
    return this.shadow.get(id);
  }

  getNodeLive(id: string): BaseNode | undefined {
    if (this.hasPendingHierarchyChanges()) {
      // A node's effective parent depends only on its ancestor chain. Avoid
      // scanning the scene for single-node reads inside bulk transactions.
      const chain = new Map<string, { readonly parentId: unknown }>();
      let current: string | null = id;
      while (current !== null && !chain.has(current)) {
        const yNode = this.yNodes.get(current);
        if (
          !yNode ||
          typeof yNode.get(SYS_ID) !== 'string' ||
          typeof yNode.get(SYS_TYPE) !== 'string'
        )
          break;
        const parentId = yNode.get(SYS_PARENT_ID);
        chain.set(current, { parentId });
        current = typeof parentId === 'string' ? parentId : null;
      }
      const yNode = this.yNodes.get(id);
      const node = yNode ? rebuildShadow(yNode) : null;
      if (!node) return undefined;
      return { ...node, parentId: projectParentLinks(chain).get(id) ?? null };
    }
    const yNode = this.yNodes.get(id);
    const node = yNode ? rebuildShadow(yNode) : null;
    return node
      ? { ...node, parentId: this.shadow.get(id)?.parentId ?? null }
      : undefined;
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    if (this.requiresLiveTransactionRead()) {
      return this.readLiveNodes();
    }
    return this.nodeIndex.getAllNodes();
  }

  getRootIds(): readonly string[] {
    return this.getChildIds(null);
  }

  /**
   * Reference-stable id array outside writes; cached until structural change.
   * During an active Yjs transaction this reads the authoritative Y.Map state
   * instead, so callers can observe earlier writes in the same atomic batch.
   */
  getChildIds(parentId: string | null): readonly string[] {
    if (this.requiresLiveTransactionRead()) {
      return this.getLiveChildEntries(parentId).map(({ id }) => id);
    }
    return this.nodeIndex.sortedChildIdsOf(parentId);
  }

  /**
   * LIVE child ids of `parentId`, correct even when called mid-write-batch.
   *
   * Outside a Yjs transaction the shadow `byParent` index is authoritative, so
   * we delegate to the cached {@link getChildIds}. INSIDE an outer transaction
   * (a coalescing `doc.atomic` / `batchUpdate`) the shadow hasn't rebuilt yet —
   * a just-moved/removed child would still appear under its old parent — so we
   * scan the authoritative parent-link state in `yNodes` directly, ordered by
   * the same `(fractional index, id)` tuple as the cached read.
   */
  getChildIdsLive(parentId: string | null): readonly string[] {
    return this.getChildIds(parentId);
  }

  /** Sorted (id, fractional index) pairs for the children of `parentId`. */
  getChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[] {
    if (this.requiresLiveTransactionRead()) {
      return this.getLiveChildEntries(parentId);
    }
    const ids = this.nodeIndex.sortedChildIdsOf(parentId);
    return ids.map((id) => ({
      id,
      index: (this.yNodes.get(id)?.get(SYS_INDEX) as string | undefined) ?? '',
    }));
  }

  getChildren(parentId: string): BaseNode[] {
    return this.getChildIds(parentId)
      .map((id) => this.getNode(id))
      .filter((n): n is BaseNode => !!n);
  }

  getParent(id: string): BaseNode | null {
    const node = this.getNode(id);
    if (!node?.parentId) return null;
    return this.getNode(node.parentId) ?? null;
  }

  /** Nearest-first chain of parents up to the root. */
  getAncestors(id: string): BaseNode[] {
    const ancestors: BaseNode[] = [];
    let current = this.getNode(id);
    while (current?.parentId) {
      const parent = this.getNode(current.parentId);
      if (!parent) break;
      ancestors.push(parent);
      current = parent;
    }
    return ancestors;
  }

  /** Depth-first descendants under `id` (excluding the node itself). */
  getDescendants(id: string): BaseNode[] {
    const out: BaseNode[] = [];
    const walk = (nodeId: string) => {
      const children = this.getChildIds(nodeId);
      for (const childId of children) {
        const child = this.getNode(childId);
        if (!child) continue;
        out.push(child);
        walk(childId);
      }
    };
    walk(id);
    return out;
  }

  private getLiveChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[] {
    const entries: { id: string; index: string }[] = [];
    const nodes = this.hasPendingHierarchyChanges()
      ? this.readLiveNodes()
      : this.shadow;
    for (const [id, yNode] of this.yNodes) {
      const node = nodes.get(id);
      if (!node || node.parentId !== parentId) {
        continue;
      }
      entries.push({
        id,
        index: (yNode.get(SYS_INDEX) as string | undefined) ?? '',
      });
    }
    entries.sort((a, b) => {
      const indexOrder = compareIndices(a.index, b.index);
      if (indexOrder !== 0) return indexOrder;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    return entries;
  }

  private readLiveNodes(): Map<string, BaseNode> {
    const nodes = new Map<string, BaseNode>();
    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      if (node) nodes.set(id, node);
    }
    const parents = projectParentLinks(nodes);
    for (const [id, node] of nodes) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId) nodes.set(id, { ...node, parentId });
    }
    return nodes;
  }

  private hasPendingHierarchyChanges(): boolean {
    if (!this.requiresLiveTransactionRead()) return false;
    const transaction = this.ydoc._transaction;
    if (!transaction) return false;
    for (const [target, keys] of transaction.changed) {
      if (Object.is(target, this.yNodes)) return true;
      if (target.parent !== this.yNodes) continue;
      for (const key of keys) {
        if (key !== null && affectsHierarchy(key)) return true;
      }
    }
    return false;
  }

  /** Valid bulk writes maintain sibling groups incrementally. Projection can
   * change another node's group, so unsafe structural batches re-seed instead. */
  private prepareHierarchyWrite(node: BaseNode, parentId: string | null): void {
    if (this.hasProjectedParentLinks || this.batchNeedsProjectedSiblings) {
      this.batchNeedsProjectedSiblings = true;
      return;
    }
    // A new id cannot form a cycle in an already valid forest.
    if (!this.yNodes.has(node.id)) {
      if (parentId !== null && !this.yNodes.has(parentId)) {
        this.batchNeedsProjectedSiblings = true;
      }
      return;
    }
    const chain = new Map<string, { readonly parentId: unknown }>([
      [node.id, { parentId }],
    ]);
    let id = parentId;
    while (id !== null && !chain.has(id)) {
      const yNode = this.yNodes.get(id);
      if (!yNode) break;
      const parentId = yNode.get(SYS_PARENT_ID);
      chain.set(id, { parentId });
      id = typeof parentId === 'string' ? parentId : null;
    }
    const parents = projectParentLinks(chain);
    for (const [id, candidate] of chain) {
      if (candidate.parentId !== parents.get(id)) {
        this.batchNeedsProjectedSiblings = true;
        break;
      }
    }
  }

  private invalidateProjectedSiblings(): void {
    if (this.hasProjectedParentLinks || this.batchNeedsProjectedSiblings) {
      this.batchSiblings.clear();
    }
  }

  private requiresLiveTransactionRead(): boolean {
    // During observer fan-out phase 1 has already rebuilt the structural-
    // sharing shadow, so it remains the canonical subscriber view. The live
    // path is only for caller code executing before that observer boundary.
    return this.ydoc._transaction != null && !this.isNotifying;
  }

  getVersion(): number {
    return this.versionCounter;
  }

  getStructuralVersion(): number {
    return this.structuralCounter;
  }

  /**
   * Drains the set of ids changed since the last call. Accumulates across
   * observer batches so a polling consumer (e.g. the renderer's
   * `DirtyTracker`, which runs on the next rAF tick) sees every mutation
   * even if several batches fired between polls.
   *
   * Side effect: also clears the touched-component and precise transform
   * accumulators. Drain either before changed ids when needed.
   */
  getRecentChangedNodeIds(): ReadonlySet<string> {
    return this.recentChanges.drainChangedNodeIds();
  }

  /**
   * Drains the per-node component keys touched since the last call — the
   * precise companion to `getRecentChangedNodeIds()`. Returns only nodes that
   * received incremental component edits (`'touched'` op); nodes that were
   * added / recreated / removed are ABSENT (a polling consumer treats "in
   * changed-ids but absent here" as a full update). Accumulates (unions)
   * across observer batches, then swap-and-clears so the next call starts
   * fresh — mirrors `getRecentChangedNodeIds()`.
   *
   * NOTE: `getRecentChangedNodeIds()` clears this accumulator as a side effect
   * (so the page-switch stale-discard path can't leak). Consumers draining
   * BOTH in the same poll MUST call `getRecentTouchedComponents()` BEFORE
   * `getRecentChangedNodeIds()`, or this returns empty.
   */
  getRecentTouchedComponents(): ReadonlyMap<
    string,
    ReadonlySet<keyof NodeComponents>
  > {
    return this.recentChanges.drainTouchedComponents();
  }

  getRecentTransformPositionOnly(): ReadonlyMap<string, boolean> {
    return this.recentChanges.drainTransformPositionOnly();
  }

  // --- Writes ---

  batchUpdate(fn: () => void): void {
    this.assertNotNotifying('batchUpdate');
    transact(this.ydoc, this.origin, fn);
  }

  addNode(
    node: BaseNode,
    parentId?: string | null,
    index?: number,
    options?: AddNodeOptions,
  ): void {
    devTrace('scene-graph.add-node.begin', () => ({
      graphId: this.debugId,
      nodeId: node.id,
      type: node.type,
      requestedParentId: parentId ?? null,
      nodeParentId: node.parentId,
      index: index ?? null,
      preserveFractionalPosition: options?.preserveFractionalPosition ?? false,
      transform: node.components.transform,
      alreadyExists: this.yNodes.has(node.id),
      yNodeCountBefore: this.yNodes.size,
    }));
    this.assertNotNotifying('addNode');
    if (this.yNodes.has(node.id)) {
      if (IS_DEV)
        throw new Error(
          `SceneGraph.addNode: node id "${node.id}" already exists`,
        );
      return;
    }
    if (node.components.constraints) {
      decodeCanonicalConstraints(
        node.components.constraints.horizontal,
        node.components.constraints.vertical,
      );
    }
    if (node.components.radialShape) {
      // Fail closed up-front (before any Yjs write) — a corrupt authoring node
      // is rejected without leaving partial state, mirroring constraints.
      decodeCanonicalRadialShape(
        node.components.radialShape.pointCount,
        node.components.radialShape.innerRatio,
      );
    }
    this.batchSiblings.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        this.prepareHierarchyWrite(node, parentId ?? null);
        const sysIndex = this.batchSiblings.computeIndexAt(
          parentId ?? null,
          index,
        );
        const yNode = buildNodeYMap(node, parentId ?? null, sysIndex, options);
        this.yNodes.set(node.id, yNode); // attach before nested-Y-type writes
        populateNestedYTypes(yNode, node);
        this.batchSiblings.record(parentId ?? null, node.id, sysIndex);
        this.invalidateProjectedSiblings();
      });
    });
    devTrace('scene-graph.add-node.end', () => ({
      graphId: this.debugId,
      nodeId: node.id,
      yNodeExists: this.yNodes.has(node.id),
      shadowExists: this.shadow.has(node.id),
      yNodeCountAfter: this.yNodes.size,
      version: this.versionCounter,
      structuralVersion: this.structuralCounter,
    }));
  }

  removeNode(id: string): void {
    devTrace('scene-graph.remove-node.begin', () => ({
      graphId: this.debugId,
      nodeId: id,
      yNodeExists: this.yNodes.has(id),
      shadowNode: this.shadow.get(id),
      yNodeCountBefore: this.yNodes.size,
    }));
    this.assertNotNotifying('removeNode');
    transact(this.ydoc, this.origin, () => {
      let victims: string[];
      if (this.hasPendingHierarchyChanges()) {
        const nodes = this.readLiveNodes();
        const children = new Map<string, string[]>();
        for (const [nodeId, node] of nodes) {
          if (node.parentId === null) continue;
          const siblings = children.get(node.parentId) ?? [];
          siblings.push(nodeId);
          children.set(node.parentId, siblings);
        }
        victims = [];
        const pending = [...(children.get(id) ?? [])];
        while (pending.length) {
          const nodeId = pending.pop()!;
          victims.push(nodeId);
          pending.push(...(children.get(nodeId) ?? []));
        }
      } else {
        victims = this.nodeIndex.collectDescendants(id);
      }
      victims.push(id);
      for (const vid of victims) {
        const yNode = this.yNodes.get(vid);
        if (!yNode) continue;
        this.batchSiblings.drop(
          (yNode.get(SYS_PARENT_ID) as string | null) ?? null,
          vid,
        );
        this.yNodes.delete(vid);
      }
      this.invalidateProjectedSiblings();
    });
    devTrace('scene-graph.remove-node.end', () => ({
      graphId: this.debugId,
      nodeId: id,
      yNodeExists: this.yNodes.has(id),
      shadowExists: this.shadow.has(id),
      yNodeCountAfter: this.yNodes.size,
      version: this.versionCounter,
      structuralVersion: this.structuralCounter,
    }));
  }

  /**
   * Delete only this node's own Y.Map entry without traversing descendants.
   * Use this in place of `removeNode` when all children have already been
   * moved away (e.g. `unwrapContainer`) — especially when running inside an
   * outer Yjs transaction where the `byParent` shadow index hasn't been
   * rebuilt yet and `collectDescendants` would return stale results.
   */
  removeNodeOnly(id: string): void {
    this.assertNotNotifying('removeNodeOnly');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      this.batchNeedsProjectedSiblings = true;
      this.batchSiblings.drop(
        (yNode.get(SYS_PARENT_ID) as string | null) ?? null,
        id,
      );
      this.yNodes.delete(id);
      this.invalidateProjectedSiblings();
    });
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    this.assertNotNotifying('moveNode');
    this.batchSiblings.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        const yNode = this.yNodes.get(id);
        if (!yNode) return;
        const node = this.getNodeLive(id);
        if (node) this.prepareHierarchyWrite(node, newParentId);
        const oldParentId = (yNode.get(SYS_PARENT_ID) as string | null) ?? null;
        const sysIndex = this.batchSiblings.computeIndexAt(newParentId, index);
        yNode.set(SYS_PARENT_ID, newParentId);
        yNode.set(SYS_INDEX, sysIndex);
        // Batch sibling cache: the node leaves its old slot and lands at the
        // new index — AFTER computeIndexAt, so a same-parent reposition sees
        // the same sibling set the live-scan path saw (self included).
        this.batchSiblings.drop(oldParentId, id);
        this.batchSiblings.drop(newParentId, id);
        this.batchSiblings.record(newParentId, id, sysIndex);
        this.invalidateProjectedSiblings();
      });
    });
  }

  reorderChildren(parentId: string, newOrder: readonly string[]): void {
    this.assertNotNotifying('reorderChildren');
    let writes = 0;
    transact(this.ydoc, this.origin, () => {
      // The reorder rewrites the parent's whole sys:index chain — drop the
      // batch sibling cache entry so a later nested computeIndexAt re-seeds
      // from the live (rewritten) state instead of the stale snapshot.
      this.batchSiblings.invalidateForReorder(parentId);
      let prev: string | null = null;
      for (const id of newOrder) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        if (this.getNode(id)?.parentId !== parentId) continue;
        const next = indexAfter(prev);
        yNode.set(SYS_INDEX, next);
        prev = next;
        writes++;
      }
    });
    if (IS_DEV && writes === 0 && newOrder.length > 0) {
      console.warn(
        `[SceneGraph] reorderChildren('${parentId}'): no matching children written; newOrder had ${newOrder.length} ids but none belonged to this parent`,
      );
    }
  }

  updateNode(
    id: string,
    partial: Partial<Pick<BaseNode, 'name' | 'type'>>,
  ): void {
    this.assertNotNotifying('updateNode');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      if (partial.name !== undefined) yNode.set(SYS_NAME, partial.name);
      if (partial.type !== undefined) yNode.set(SYS_TYPE, partial.type);
    });
  }

  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
    options?: UpdateComponentOptions,
  ): void {
    this.assertNotNotifying('updateComponent');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      writeComponentPartial(yNode, key, partial, options);
    });
  }

  removeComponent(id: string, key: OptionalComponentKey): void {
    this.assertNotNotifying('removeComponent');
    if (IS_DEV && key === 'children') {
      const childCount = this.nodeIndex.childSetSize(id);
      if (childCount > 0) {
        throw new Error(
          `SceneGraph.removeComponent('${id}', 'children'): parent still has ${childCount} child(ren); move or remove them first.`,
        );
      }
    }
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      clearComponent(yNode, key);
    });
  }

  /** Delete one explicit instance-property override without replacing the
   * nested CRDT map, so concurrent writes to other definition ids compose. */
  removeComponentPropertyValue(id: string, defId: string): void {
    this.assertNotNotifying('removeComponentPropertyValue');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      const values = yNode?.get(COMPONENT_PROPERTIES) as
        | Y.Map<string | boolean>
        | undefined;
      if (values?.has(defId)) values.delete(defId);
    });
  }

  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void {
    this.assertNotNotifying('updateCollectionItem');
    transact(this.ydoc, this.origin, () => {
      updateCollectionItemIn(this.yNodes, nodeId, collection, index, partial);
    });
  }

  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void {
    this.assertNotNotifying('replaceCollectionItems');
    transact(this.ydoc, this.origin, () => {
      replaceCollectionItemsIn(this.yNodes, nodeId, collection, items);
    });
  }

  /**
   * Delete a single field from a collection item. Use this when an optional
   * field should physically disappear from the Y.Map (vs. `updateCollectionItem`
   * which skips undefined values to preserve omit-this-key semantics).
   */
  clearCollectionItemField<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    field: keyof CollectionItem<K> & string,
  ): void {
    this.assertNotNotifying('clearCollectionItemField');
    transact(this.ydoc, this.origin, () => {
      clearCollectionItemFieldIn(this.yNodes, nodeId, collection, index, field);
    });
  }

  /**
   * Find a collection item's sort-order index by its `referenceId`. Reads
   * directly from the Y.Map CRDT state (not the POJO shadow), so it sees
   * writes queued in the current Yjs transaction. Use this inside a
   * transaction where the shadow hasn't rebuilt yet.
   */
  findCollectionItemIndex<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemKey: string,
  ): number {
    return findCollectionItemIndexIn(this.yNodes, nodeId, collection, itemKey);
  }

  /**
   * Decode ONE collection item (fill / stroke / effect) at its sort-order
   * `index`, reading the live Y.Map CRDT directly instead of the POJO shadow —
   * so it reflects writes already queued in the SAME Yjs transaction (where the
   * shadow hasn't rebuilt yet). This is the read companion to
   * `updateCollectionItem`: a caller that patches an item and then re-reads it
   * within one `batchUpdate` sees its own write compose. Strokes decode their
   * `weight` through the canonical `decodeStrokeWeight` — the SAME fail-closed
   * gate the shadow rebuild runs — so a corrupt weight throws rather than
   * leaking. Returns `undefined` when the collection or index is absent.
   */
  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): CollectionItem<K> | undefined {
    return readCollectionItem(this.yNodes, nodeId, collection, index);
  }

  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void {
    this.assertNotNotifying('insertCollectionItem');
    transact(this.ydoc, this.origin, () => {
      insertCollectionItemIn(this.yNodes, nodeId, collection, item, index);
    });
  }

  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void {
    this.assertNotNotifying('removeCollectionItem');
    transact(this.ydoc, this.origin, () => {
      removeCollectionItemIn(this.yNodes, nodeId, collection, index);
    });
  }

  // --- Subscriptions ---

  subscribeNode(nodeId: string, cb: NodeListener): () => void {
    return this.subscriptions.subscribeNode(nodeId, cb);
  }

  subscribeChildren(parentId: string | null, cb: ChildrenListener): () => void {
    return this.subscriptions.subscribeChildren(parentId, cb);
  }

  subscribeStructure(cb: StructureListener): () => void {
    return this.subscriptions.subscribeStructure(cb);
  }

  subscribeAll(
    cb: CausalAllListener,
    options: { readonly causal: true },
  ): () => void;
  subscribeAll(cb: AllListener): () => void;
  subscribeAll(
    cb: AllListener | CausalAllListener,
    options?: { readonly causal: true },
  ): () => void {
    return this.subscriptions.subscribeAll(cb, options);
  }

  // --- Internals ---

  private assertNotNotifying(method: string): void {
    if (IS_DEV && this.isNotifying) {
      throw new Error(
        `SceneGraph.${method}() called from inside an observer/hook. ` +
          `Hooks must not synchronously mutate the graph. Defer via queueMicrotask().`,
      );
    }
  }

  // --- Observer pipeline (§4.5) ---

  private handleObserver(
    events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ): void {
    // A hook or subscriber in the current batch may have called `destroy()`;
    // Yjs can still deliver queued nested events for the same batch. Bail out
    // so we don't operate on cleared shadow/listener state.
    if (this.destroyed) return;
    this.batchSiblings.clear();
    this.batchNeedsProjectedSiblings = false;
    const causal = this.subscriptions.hasCausalListeners()
      ? {
          source: { local: transaction.local, origin: transaction.origin },
          facts: copyWriteFacts(events, this.yNodes),
        }
      : undefined;
    const batch = scanEvents(events, this.yNodes, this.shadow);
    if (batch.empty) return;
    devTrace('scene-graph.observer-batch.begin', () => ({
      graphId: this.debugId,
      nodeOps: [...batch.nodeOps],
      touched: [...batch.touched].map(([id, keys]) => [id, [...keys]]),
      parentChanges: [...batch.parentChanges],
      yNodeCount: this.yNodes.size,
      versionBefore: this.versionCounter,
      structuralVersionBefore: this.structuralCounter,
    }));

    this.isNotifying = true;
    try {
      const hierarchyChanged = events.some(
        (event) =>
          event.target === this.yNodes ||
          (event.path.length === 1 &&
            [...event.changes.keys.keys()].some(affectsHierarchy)),
      );
      const previousParents =
        hierarchyChanged && !this.canAppendToCanonicalForest(batch)
          ? new Map([...this.shadow].map(([id, node]) => [id, node.parentId]))
          : undefined;
      this.applyShadowChanges(batch);
      if (previousParents)
        this.applyHierarchyProjection(batch, previousParents);
      this.invalidateCaches(batch);
      this.fireHooks(batch);
      this.subscriptions.fanOut(
        batch,
        this.recentChanges.currentBatch(),
        (id) => this.shadow.get(id),
        (pid) => this.nodeIndex.sortedChildIdsOf(pid),
        causal,
      );
      devTrace('scene-graph.observer-batch.applied', () => ({
        graphId: this.debugId,
        nodeOps: [...batch.nodeOps],
        yNodeCount: this.yNodes.size,
        shadowCount: this.shadow.size,
        versionAfter: this.versionCounter,
        structuralVersionAfter: this.structuralCounter,
      }));
    } finally {
      // Auto-clear the per-batch dirty set so it doesn't grow across batches.
      // Consumers that need it read it inside their subscribeAll callback.
      this.recentChanges.clearBatch();
      this.removedShadows.clear();
      this.isNotifying = false;
    }
  }

  /** A fresh leaf under an existing canonical parent cannot close a cycle.
   * Any old orphan/cut edge invalidates this certificate, so a late parent
   * still uses the complete deterministic projection. Check before copying
   * the old forest; valid single-node appends must remain constant work.
   */
  private canAppendToCanonicalForest(batch: ObserverBatch): boolean {
    if (this.hasProjectedParentLinks) return false;
    for (const [id, op] of batch.nodeOps) {
      if (op !== 'added') return false;
      const parentId = this.yNodes.get(id)?.get(SYS_PARENT_ID);
      if (parentId === null) continue;
      if (
        typeof parentId !== 'string' ||
        parentId === id ||
        !this.shadow.has(parentId)
      )
        return false;
    }
    return true;
  }

  /** Phase 1 — rebuild shadow cache + byParent index per NodeOp. */
  private applyShadowChanges(batch: ObserverBatch): void {
    for (const [id, op] of batch.nodeOps) {
      switch (op) {
        case 'removed': {
          const prev = this.shadow.get(id);
          if (prev) {
            this.removedShadows.set(id, prev);
            this.nodeIndex.indexRemove(id, prev.parentId ?? null);
          }
          this.shadow.delete(id);
          this.recentChanges.recordChanged(id);
          break;
        }
        case 'recreated': {
          const prev = this.shadow.get(id);
          if (prev) {
            this.removedShadows.set(id, prev);
            this.nodeIndex.indexRemove(id, prev.parentId ?? null);
          }
          this.shadow.delete(id);
          const yNode = this.yNodes.get(id);
          if (!yNode) {
            this.recentChanges.recordChanged(id);
            break;
          }
          const node = rebuildShadow(yNode);
          if (!node) {
            this.recentChanges.recordChanged(id);
            break;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id);
          // Fresh sys:index written; invalidate parent's sort cache.
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'added': {
          const yNode = this.yNodes.get(id);
          if (!yNode) continue;
          const node = rebuildShadow(yNode);
          if (!node) continue;
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id);
          // Fresh sys:index written; invalidate parent's sort cache.
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'touched': {
          const yNode = this.yNodes.get(id);
          if (!yNode) continue;
          const prev = this.shadow.get(id);
          const prefixes = batch.touched.get(id);
          const next = rebuildShadow(yNode, prev, prefixes);
          if (!next) continue;
          // Parent intent is projected once after the whole batch. Preserve
          // the effective link here, including on the transform-only hot path.
          if (prev) next.parentId = prev.parentId;
          this.shadow.set(id, next);
          this.recentChanges.recordChanged(id);
          // Accumulate WHICH components changed for the polling consumer.
          // Union across batches (don't overwrite) — multiple observer
          // batches can fire between two `getRecentTouchedComponents()`
          // drains. Only the `'touched'` op populates this; structural ops
          // stay absent (= full update signal).
          this.recentChanges.recordTouched(id, prefixes);
          this.recentChanges.recordTransformPositionOnly(
            id,
            batch.transformPositionOnly.get(id),
          );
          break;
        }
        default:
          assertNever(op);
      }
    }
  }

  /** Propagate indirect parent changes (cycle cuts, orphans and arrivals) too. */
  private applyHierarchyProjection(
    batch: ObserverBatch,
    previousParents: ReadonlyMap<string, string | null>,
  ): void {
    const parents = projectParentLinks(this.shadow, (id) =>
      this.yNodes.get(id)?.get(SYS_PARENT_ID),
    );
    this.hasProjectedParentLinks = false;
    batch.reparented.clear();
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (this.yNodes.get(id)?.get(SYS_PARENT_ID) !== parentId)
        this.hasProjectedParentLinks = true;
      if (node.parentId !== parentId) {
        this.nodeIndex.indexMove(id, node.parentId, parentId);
        this.shadow.set(id, { ...node, parentId });
      }
      const previousParentId = previousParents.get(id);
      const op = batch.nodeOps.get(id);
      if (op === 'added' || op === 'recreated')
        batch.parentsAffected.add(parentId);
      if (previousParentId === undefined || previousParentId === parentId)
        continue;
      batch.parentChanges.add(id);
      batch.parentsAffected.add(previousParentId);
      batch.parentsAffected.add(parentId);
      batch.reparented.set(id, { previousParentId, parentId });
      this.recentChanges.recordFullChange(id);
    }
  }

  /** Phase 1b — bump counters, drop stale caches. parentsAffected is computed
   *  up front in `scanEvents` (phase purity: scan computes, apply applies). */
  private invalidateCaches(batch: ObserverBatch): void {
    this.versionCounter++;
    let structural = 0;
    for (const op of batch.nodeOps.values()) {
      if (op === 'added' || op === 'removed' || op === 'recreated')
        structural++;
    }
    if (structural > 0 || batch.parentChanges.size) {
      this.structuralCounter++;
    }

    // Invalidate cached views before fan-out.
    this.nodeIndex.invalidateAllNodes();
    for (const pid of batch.parentsAffected)
      this.nodeIndex.invalidateSortedChildren(pid);
    for (const pid of batch.parentsWithReorder)
      this.nodeIndex.invalidateSortedChildren(pid);
  }

  /** Phase 2 — fire lifecycle hooks. */
  private fireHooks(batch: ObserverBatch): void {
    const hooks = this.hooks;
    if (!hooks) return;
    // Order matters for index-maintaining hooks (e.g. BindingIndex): for a
    // `recreated` node, the fresh shadow has the new bindings and the
    // removedShadow has the old. If `onNodeAdded` fires first (tracking new)
    // and `onNodeRemoved` fires second (untracking old), the common case of
    // "same paths before+after" produces track→untrack = empty index. Fire
    // removes first so a recreated node ends up net-tracked.
    for (const [id, op] of batch.nodeOps) {
      if (op === 'removed' || op === 'recreated') {
        const prev = this.removedShadows.get(id);
        if (prev) {
          safeCall(`[SceneGraph] onNodeRemoved hook failed for ${id}`, () =>
            hooks.onNodeRemoved?.(id, prev),
          );
        }
      }
    }
    for (const [id, op] of batch.nodeOps) {
      if (op === 'added' || op === 'recreated') {
        const n = this.shadow.get(id);
        if (n) {
          safeCall(`[SceneGraph] onNodeAdded hook failed for ${id}`, () =>
            hooks.onNodeAdded?.(n),
          );
        }
      }
    }
    for (const [id, prefixes] of batch.touched) {
      // Recreated/added nodes get a full rebuild via onNodeAdded above; skip
      // component callbacks for them (the fresh node is fully new to subscribers).
      const op = batch.nodeOps.get(id);
      if (op === 'recreated' || op === 'added') continue;
      for (const p of prefixes) {
        safeCall(
          `[SceneGraph] onComponentChanged hook failed for ${id}.${p}`,
          () => hooks.onComponentChanged?.(id, p),
        );
      }
    }
    for (const [id, { previousParentId, parentId }] of batch.reparented) {
      const op = batch.nodeOps.get(id);
      if (op === 'recreated' || op === 'added') continue;
      safeCall(`[SceneGraph] onNodeReparented hook failed for ${id}`, () =>
        hooks.onNodeReparented?.(id, previousParentId, parentId),
      );
    }
  }
}
