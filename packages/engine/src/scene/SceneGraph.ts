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
 *   - `RecentChanges`           — atomic dirty journal + independent metadata reads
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
  SceneNodeSnapshot,
  NodeComponents,
  OptionalComponentKey,
} from '../nodes/types';
import type {
  AddNodeOptions,
  BatchUpdateOptions,
  SceneGraphLike,
  CollectionKey,
  CollectionItem,
  UpdateComponentOptions,
  SceneGraphCausalSubscription,
} from './SceneGraphLike';
import type { NodeLifecycleHooks } from './NodeLifecycleHooks';
import { transact } from '../crdt/transact';
import {
  rebuildShadow,
  rebuildObserverShadow,
  rebuildPositionShadow,
  rebuildTransactionShadow,
  rebuildNodePlacement,
} from './shadow';
import { placementOfNode, type NodePlacement } from './nodePlacement';
import { affectsHierarchy, projectParentLinks } from './hierarchyProjection';
import { ReadonlyMapView } from '../utils/ReadonlyMapView';
import { publishNodeSnapshot } from './nodeSnapshot';
import {
  buildNodeYMap,
  clearComponent,
  populateNestedYTypes,
  writeComponentPartial,
} from './nodeWrites';
import {
  scanObserverJournal,
  queueProjectedObserverReparent,
  type ObserverJournal,
} from './observerBatch';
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
import { RecentChanges, type RecentNodeChange } from './RecentChanges';
import { SubscriptionHub } from './SubscriptionHub';
import {
  COMPONENT_PROPERTIES,
  SYS_ID,
  INSTANCE_COMPONENT_SET_ID,
  INSTANCE_OVERRIDES_PROPERTIES,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_WIDTH,
  TRANSFORM_HEIGHT,
} from './keys';
import {
  compareIndices,
  indexAfter,
  sortedReusableIndices,
} from '../crdt/FractionalIndex';
import { IS_DEV } from '../utils/env';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { getInstanceRootNameOverride } from './instanceOverrideStorage';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import { assertNever } from '../utils/assert';
import { safeCall } from '../crdt/observerDispatch';
import {
  measureDevWork,
  devTrace,
  devTraceId,
  devTraceObjectId,
} from '@repo/shared';

interface ShadowChangeSummary {
  readonly xyMetadata: boolean;
  readonly hasStructural: boolean;
}

export type NodeListener = (node: SceneNodeSnapshot | undefined) => void;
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

declare const nativeTransformWriteTokenBrand: unique symbol;
export type NativeTransformWriteToken = string & {
  readonly [nativeTransformWriteTokenBrand]: true;
};

// Weak construction provenance only: no node/history data is retained here.
const nativeSceneReaders = new WeakSet<object>();

export class SceneGraph implements SceneGraphCausalSubscription {
  private readonly debugId = devTraceId('scene-graph');
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;

  private readonly shadow = new Map<string, SceneNodeSnapshot>();
  // Precise reuse requires a fully hydrated canonical projection. Yjs keeps
  // writes after an observer rejects them, so any failed/null rebuild revokes
  // that proof for this owner. Only fresh hydration can establish it again.
  private shadowProjectionComplete = true;
  private readonly removedShadows = new Map<string, SceneNodeSnapshot>();

  // Collaborators (one state-slice each; disjoint writer-sets).
  private readonly nodeIndex: NodeIndex;
  private readonly batchSiblings: BatchSiblingAllocator;
  private readonly recentChanges = new RecentChanges();
  private readonly subscriptions = new SubscriptionHub();

  private versionCounter = 0;
  private nonPositionCounter = 0;
  private structuralCounter = 0;
  private isNotifying = false;
  private destroyed = false;
  // Derived hierarchy index state, refreshed at hydration/observer boundaries.
  private hasProjectedParentLinks = false;
  // Mutation work flag: unsafe links require reseeding transaction siblings.
  private batchNeedsProjectedSiblings = false;
  // Scalar read authority only while the completed publication runs node hooks.
  private hookPublicationVersion: number | undefined;

  // Call-local write proof: disposed in batchUpdate finally; no node data retained.
  private batchReadContext?: {
    transaction: Y.Transaction;
    cursor: ReturnType<Y.Transaction['changed']['keys']>;
    seen: number;
    directOnly: boolean;
  };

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
      () =>
        !this.destroyed &&
        !this.isNotifying &&
        !this.hasProjectedParentLinks &&
        !this.batchNeedsProjectedSiblings &&
        this.shadowProjectionComplete &&
        isNativeSceneReader(this),
      () => this.readLiveParentLinks(),
    );
    devTrace('scene-graph.created', () => ({
      graphId: this.debugId,
      graph: devTraceObjectId(this, 'graph'),
      initialYNodeCount: yNodes.size,
    }));

    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      if (!node) {
        this.shadowProjectionComplete = false;
        continue;
      }
      this.shadow.set(id, node);
    }
    const parents = projectParentLinks(this.shadow);
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId) this.hasProjectedParentLinks = true;
      if (node.parentId !== parentId)
        this.shadow.set(id, publishNodeSnapshot({ ...node, parentId }));
      this.nodeIndex.indexAdd(id, parentId);
    }

    // Stored as a bound field so `destroy()` can detach it via unobserveDeep.
    this.observerCallback = (events, transaction) =>
      measureDevWork(
        'scene.observer',
        () => this.handleObserver(events, transaction),
        () => ({ graphId: this.debugId, events: events.length }),
      );
    this.yNodes.observeDeep(this.observerCallback);
    if (new.target === SceneGraph) nativeSceneReaders.add(this);
  }

  /** Closed native revision facts; foreign/subclass/projected readers decline. */
  static readNativeRevision(graph: object): {
    readonly version: number;
    readonly nonPositionVersion: number;
    readonly complete: boolean;
  } | null {
    if (!isNativeSceneReader(graph)) return null;
    if (graph.destroyed || graph.isNotifying || graph.ydoc._transaction != null)
      return null;
    return {
      version: graph.versionCounter,
      nonPositionVersion: graph.nonPositionCounter,
      complete: graph.shadowProjectionComplete,
    };
  }

  /** Opaque live write identity, including writes inside the caller's transaction.
   * Only the native owner can certify a field; no mutable Yjs object escapes. */
  static readNativeTransformWriteToken(
    graph: object,
    nodeId: string,
    field: 'x' | 'y' | 'width' | 'height',
  ): NativeTransformWriteToken | undefined {
    if (
      !isNativeSceneReader(graph) ||
      !hasUnchangedNativeMethods(graph, nativeTransformWriteMethods) ||
      graph.destroyed ||
      !graph.shadowProjectionComplete
    )
      return undefined;
    const key = transformScalarKey(field);
    if (key === undefined) return undefined;
    const item = graph.yNodes.get(nodeId)?._map.get(key);
    // Immutable coordinates retain neither mutable IDs nor linked Item history.
    return item && !item.deleted
      ? (`${item.id.client}:${item.id.clock}` as NativeTransformWriteToken)
      : undefined;
  }

  /** Recognize a native Undo restoration of this exact field without retaining
   * Yjs structures. Independent writes, including same-value ABA, are unrelated. */
  static matchesNativeTransformWriteToken(
    graph: object,
    nodeId: string,
    field: 'x' | 'y' | 'width' | 'height',
    token: NativeTransformWriteToken,
  ): boolean {
    const currentToken = originalNativeTransformWriteToken(
      graph,
      nodeId,
      field,
    );
    if (currentToken === undefined || typeof token !== 'string') return false;
    if (currentToken === token) return true;
    if (!isNativeSceneReader(graph)) return false;
    const match = /^(\d{1,16}):(\d{1,16})$/.exec(token);
    if (!match) return false;
    const client = Number(match[1]);
    const clock = Number(match[2]);
    if (!Number.isSafeInteger(client) || !Number.isSafeInteger(clock))
      return false;
    const key = transformScalarKey(field);
    if (key === undefined) return false;
    const parent = graph.yNodes.get(nodeId);
    const current = parent?._map.get(key);
    if (!parent || !current) return false;
    let id = Y.createID(client, clock);
    // Only this field's finite native redo chain is visited. A temporary cycle
    // guard declines malformed history without imposing a correctness cutoff.
    const seen = new Set<string>();
    while (true) {
      const coordinate = `${id.client}:${id.clock}`;
      if (seen.has(coordinate)) return false;
      seen.add(coordinate);
      if (id.clock >= Y.getState(graph.ydoc.store, id.client)) return false;
      const item = Y.getItem(graph.ydoc.store, id);
      if (
        !(item instanceof Y.Item) ||
        item.parent !== parent ||
        item.parentSub !== key
      )
        return false;
      const offset = id.clock - item.id.clock;
      if (item === current && offset === 0) return !item.deleted;
      if (!item.redone) return false;
      id = Y.createID(item.redone.client, item.redone.clock + offset);
    }
  }

  /** Hooks read this publication's shadow, even if a later Yjs cleanup is queued. */
  static readNativeHookPublication(graph: object): number | undefined {
    if (
      !isNativeSceneReader(graph) ||
      graph.destroyed ||
      !graph.isNotifying ||
      !graph.shadowProjectionComplete ||
      graph.hookPublicationVersion !== graph.versionCounter
    )
      return undefined;
    return graph.hookPublicationVersion;
  }

  /** Prepared writes require a closed writer and no unpublished observer cleanup. */
  static readNativeMutationRevision(
    graph: SceneGraphLike,
  ): ReturnType<typeof SceneGraph.readNativeRevision> {
    if (
      !isNativeSceneReader(graph) ||
      !hasUnchangedNativeMethods(graph, nativePreparedWriteMethods) ||
      graph.ydoc._transactionCleanups.length !== 0
    )
      return null;
    return SceneGraph.readNativeRevision(graph);
  }

  /** Detach the Yjs observer and clear all listeners, shadows, and caches.
   *  Call when the owning page is removed so the SceneGraph can be GC'd. */
  destroy(): void {
    nativeSceneReaders.delete(this);
    this.destroyed = true;
    this.yNodes.unobserveDeep(this.observerCallback);
    this.subscriptions.clear();
    this.recentChanges.dispose();
    this.shadow.clear();
    this.shadowProjectionComplete = false;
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

  getNode(id: string): SceneNodeSnapshot | undefined {
    if (this.requiresLiveTransactionRead()) {
      if (this.hasPendingHierarchyChanges(id)) return this.getNodeLive(id);
      const yNode = this.yNodes.get(id);
      if (!yNode) return undefined;
      if (this.canReadUnchangedBatchNode(yNode)) return this.shadow.get(id);
      const node = this.readTransactionNode(id, yNode);
      if (!node) return undefined;
      const parentId = this.shadow.get(id)?.parentId ?? null;
      return node.parentId === parentId
        ? node
        : publishNodeSnapshot({ ...node, parentId });
    }
    return this.shadow.get(id);
  }

  private canReadUnchangedBatchNode(yNode: Y.Map<unknown>): boolean {
    const context = this.batchReadContext;
    const transaction = this.ydoc._transaction;
    const changes: ReadonlyMap<object, ReadonlySet<string | null>> | undefined =
      transaction?.changed;
    if (
      context === undefined ||
      transaction == null ||
      transaction !== context.transaction ||
      !context.directOnly ||
      !this.shadowProjectionComplete ||
      changes?.has(this.yNodes)
    )
      return false;
    // Already admitted direct node types cannot disappear without changing the
    // top-level map (rejected above). A deleted unseen nested type leaves its
    // parent changed, so the target node or a remaining nested type still declines.
    while (context.seen < transaction.changed.size) {
      const next = context.cursor.next();
      if (next.done || next.value._item?.parent !== this.yNodes) {
        context.directOnly = false;
        return false;
      }
      context.seen += 1;
    }
    return !changes?.has(yNode);
  }

  getNodePlacement(id: string): NodePlacement | undefined {
    if (this.ydoc._transaction != null && !this.isNotifying) {
      if (this.hasPendingHierarchyChanges(id))
        return placementOfNode(this.getNodeLive(id));
      const yNode = this.yNodes.get(id);
      // Live reads still own their transform; unchanged canonical fields
      // need no second Yjs decode before their first write.
      if (
        yNode &&
        (!this.requiresLiveTransactionRead() ||
          this.canReadUnchangedBatchNode(yNode))
      ) {
        const node = this.shadow.get(id);
        return (
          node && {
            parentId: node.parentId,
            transform: Object.freeze({ ...node.components.transform }),
          }
        );
      }
      const placement = yNode ? rebuildNodePlacement(yNode) : undefined;
      return placement
        ? { ...placement, parentId: this.shadow.get(id)?.parentId ?? null }
        : undefined;
    }
    return placementOfNode(this.shadow.get(id));
  }

  getNodeLive(id: string): SceneNodeSnapshot | undefined {
    if (this.hasPendingHierarchyChanges(id)) {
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
      const node = yNode ? this.readTransactionNode(id, yNode) : null;
      if (!node) return undefined;
      return publishNodeSnapshot({
        ...node,
        parentId: projectParentLinks(chain).get(id) ?? null,
      });
    }
    if (this.requiresLiveTransactionRead()) return this.getNode(id);
    const yNode = this.yNodes.get(id);
    const node = yNode ? rebuildShadow(yNode) : null;
    return node
      ? publishNodeSnapshot({
          ...node,
          parentId: this.shadow.get(id)?.parentId ?? null,
        })
      : undefined;
  }

  *getNodeNames(): IterableIterator<string> {
    for (const yNode of this.yNodes.values()) {
      const authoredName = yNode.has(INSTANCE_COMPONENT_SET_ID)
        ? getInstanceRootNameOverride(
            yNode.get(INSTANCE_OVERRIDES_PROPERTIES) as
              | NonNullable<NodeComponents['instanceOverrides']>['properties']
              | undefined,
          )
        : undefined;
      const name: unknown = authoredName ?? yNode.get(SYS_NAME);
      if (typeof name === 'string') yield name;
    }
  }

  getAllNodes(): ReadonlyMap<string, SceneNodeSnapshot> {
    if (this.requiresLiveTransactionRead()) {
      if (this.hasPendingHierarchyChanges()) return this.readLiveNodes();
      const nodes = new Map<string, SceneNodeSnapshot>();
      for (const [id, yNode] of this.yNodes) {
        const node = this.readTransactionNode(id, yNode);
        if (node) {
          const parentId = this.shadow.get(id)?.parentId ?? null;
          nodes.set(
            id,
            node.parentId === parentId
              ? node
              : publishNodeSnapshot({ ...node, parentId }),
          );
        }
      }
      return new ReadonlyMapView(nodes);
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

  getChildren(parentId: string): SceneNodeSnapshot[] {
    return this.getChildIds(parentId)
      .map((id) => this.getNode(id))
      .filter((n): n is SceneNodeSnapshot => !!n);
  }

  getParent(id: string): SceneNodeSnapshot | null {
    const node = this.getNode(id);
    if (!node?.parentId) return null;
    return this.getNode(node.parentId) ?? null;
  }

  /** Nearest-first chain of parents up to the root. */
  getAncestors(id: string): SceneNodeSnapshot[] {
    const ancestors: SceneNodeSnapshot[] = [];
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
  getDescendants(id: string): SceneNodeSnapshot[] {
    const out: SceneNodeSnapshot[] = [];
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
    const parents = this.hasPendingHierarchyChanges()
      ? this.readLiveParentLinks()
      : undefined;
    for (const [id, yNode] of this.yNodes) {
      const currentParent = parents
        ? parents.get(id)
        : this.shadow.get(id)?.parentId;
      if (currentParent !== parentId) {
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

  /** Hierarchy consumes headers only; unrelated paint must not be decoded. */
  private readLiveParentLinks(): ReadonlyMap<string, string | null> {
    const headers = new Map<string, { readonly parentId: unknown }>();
    for (const [id, node] of this.yNodes) {
      if (
        typeof node.get(SYS_ID) !== 'string' ||
        typeof node.get(SYS_TYPE) !== 'string'
      )
        continue;
      headers.set(id, { parentId: node.get(SYS_PARENT_ID) });
    }
    return projectParentLinks(headers);
  }

  private readLiveNodes(): ReadonlyMap<string, SceneNodeSnapshot> {
    const nodes = new Map<string, SceneNodeSnapshot>();
    for (const [id, yNode] of this.yNodes) {
      const node = this.readTransactionNode(id, yNode);
      if (node) nodes.set(id, node);
    }
    const parents = projectParentLinks(nodes, (id) =>
      this.yNodes.get(id)?.get(SYS_PARENT_ID),
    );
    for (const [id, node] of nodes) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId)
        nodes.set(id, publishNodeSnapshot({ ...node, parentId }));
    }
    return new ReadonlyMapView(nodes);
  }

  private hasPendingHierarchyChanges(nodeId?: string): boolean {
    if (!this.requiresLiveTransactionRead()) return false;
    const transaction = this.ydoc._transaction;
    if (!transaction) return false;
    // Queued observer writes can precede this transaction without appearing in
    // its changed set. Their authoritative parent chain must still be projected.
    const cleanups = this.ydoc._transactionCleanups;
    if (cleanups.length !== 1 || cleanups[0] !== transaction) return true;
    const changed: ReadonlyMap<
      object,
      ReadonlySet<string | null>
    > = transaction.changed;
    if (changed.has(this.yNodes)) return true;
    if (nodeId !== undefined) {
      // One node's effective parent can change only through its ancestor chain.
      // Transform batches must not rescan every changed node for each read.
      // Canonical shadow links already form a forest; raw cut/orphan intent
      // needs cycle protection until its pending parent changes are projected.
      const visited = this.hasProjectedParentLinks ? new Set<string>() : null;
      let current: string | null = nodeId;
      while (current !== null && !visited?.has(current)) {
        visited?.add(current);
        const yNode = this.yNodes.get(current);
        if (!yNode) break;
        if (changed.get(yNode)?.has(SYS_PARENT_ID)) return true;
        const parent: unknown = this.hasProjectedParentLinks
          ? yNode.get(SYS_PARENT_ID)
          : this.shadow.get(current)?.parentId;
        current = typeof parent === 'string' ? parent : null;
      }
      return false;
    }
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
  private prepareHierarchyWrite(
    node: Pick<BaseNode, 'id'>,
    parentId: string | null,
  ): void {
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
    const transaction = this.ydoc._transaction;
    if (transaction == null || this.isNotifying) return false;
    // Before the first write the published shadow is still authoritative. An
    // empty reentrant transaction may follow an unpublished change, so require
    // this transaction to be the only pending publication as well.
    const cleanups = this.ydoc._transactionCleanups;
    return !(
      transaction.changed.size === 0 &&
      this.shadowProjectionComplete &&
      cleanups.length === 1 &&
      cleanups[0] === transaction
    );
  }

  private readTransactionNode(
    id: string,
    yNode: Y.Map<unknown>,
  ): SceneNodeSnapshot | null {
    const transaction = this.ydoc._transaction;
    if (!transaction) return rebuildShadow(yNode);
    // Reentrant observer transactions are queued behind an unpublished change.
    // Their changed sets describe only the new transaction, not the preceding
    // one. A complete shadow is reusable only after every earlier transaction
    // has published; otherwise read the authoritative Y.Map directly.
    const cleanups = this.ydoc._transactionCleanups;
    if (cleanups.length !== 1 || cleanups[0] !== transaction) {
      return rebuildShadow(yNode);
    }
    // Replacement can keep an id while changing every component. The old
    // shadow is reusable only when the top-level map entry stayed the same.
    const changes: ReadonlyMap<
      object,
      ReadonlySet<string | null>
    > = transaction.changed;
    const prev = changes.get(this.yNodes)?.has(id)
      ? undefined
      : this.shadow.get(id);
    return rebuildTransactionShadow(
      yNode,
      this.shadowProjectionComplete ? prev : undefined,
      transaction,
    );
  }

  getVersion(): number {
    return this.versionCounter;
  }

  getNonPositionVersion(): number {
    return this.nonPositionCounter;
  }

  getStructuralVersion(): number {
    return this.structuralCounter;
  }

  /** Start independent delivery at current content; caller seeds once and owns disposal. */
  createChangeReader() {
    const reader = this.recentChanges.createReader();
    return {
      read: () => this.withShadowPrecision(reader.read()),
      dispose: () => reader.dispose(),
    };
  }

  /** Detach one coherent cross-batch change journal for the polling renderer. */
  getRecentNodeChanges(): ReadonlyMap<string, RecentNodeChange> {
    return this.withShadowPrecision(this.recentChanges.drainNodeChanges());
  }

  private withShadowPrecision(
    changes: ReadonlyMap<string, RecentNodeChange>,
  ): ReadonlyMap<string, RecentNodeChange> {
    if (this.shadowProjectionComplete) return changes;
    // A failed observer may revoke a witness already held by the renderer.
    // Absence would not revoke it, so publish an explicit false witness.
    return new Map(
      [...changes].map(([id, row]) => [
        id,
        {
          touched: row.touched,
          positionOnly: row.positionOnly === undefined ? undefined : false,
          ...(row.hierarchyOnly === true ? { hierarchyOnly: true } : {}),
        },
      ]),
    );
  }

  /** Precision can be revoked by a failed observer before the version advances. */
  hasCompleteShadowProjection(): boolean {
    return this.shadowProjectionComplete;
  }

  // --- Writes ---

  batchUpdateWithPublishedNodes<T>(
    calculate: (nodes: ReadonlyMap<string, SceneNodeSnapshot>) => T,
    fallback: () => T,
    needsBatch: () => boolean,
  ): T {
    const source = SceneGraph.readNativeMutationRevision(this);
    if (!source?.complete) return fallback();
    // Legacy ordering cells may execute coercion while reading children. Keep
    // their live read/error sequence instead of replacing it with membership.
    for (const node of this.yNodes.values()) {
      const index = node.get(SYS_INDEX);
      if (typeof index !== 'string') return fallback();
    }
    if (!needsBatch()) return fallback();
    let result!: T;
    this.batchUpdate(() => {
      const transaction = this.ydoc._transaction;
      // Earlier writes, including beforeTransaction callbacks, require live
      // reads. Never turn a partially published scene into a frozen cohort.
      if (
        !this.batchReadContext ||
        transaction == null ||
        transaction.changed.size !== 0 ||
        !this.shadowProjectionComplete ||
        !isNativeSceneReader(this) ||
        !hasUnchangedNativeMethods(this, nativePreparedWriteMethods)
      ) {
        result = fallback();
      } else {
        result = calculate(this.nodeIndex.getAllNodes());
      }
    });
    return result;
  }

  batchUpdate(fn: () => void, options?: BatchUpdateOptions): void {
    this.assertNotNotifying('batchUpdate');
    if (options !== undefined) {
      const source = SceneGraph.readNativeMutationRevision(this);
      if (!source?.complete || source.version !== options.expectedVersion)
        throw new Error('Prepared scene mutation is stale');
    }
    transact(this.ydoc, this.origin, () => {
      const transaction = this.ydoc._transaction;
      // beforeTransaction runs before this callback and can author raw Yjs
      // writes without advancing the published version. Reject that entry.
      if (
        options !== undefined &&
        (transaction == null ||
          transaction.changed.size !== 0 ||
          this.ydoc._transactionCleanups.length !== 1 ||
          this.ydoc._transactionCleanups[0] !== transaction ||
          !this.shadowProjectionComplete ||
          this.versionCounter !== options.expectedVersion ||
          !isNativeSceneReader(this) ||
          !hasUnchangedNativeMethods(this, nativePreparedWriteMethods))
      )
        throw new Error(
          'Prepared scene mutation changed before its first write',
        );
      const previous = this.batchReadContext;
      if (transaction == null || previous?.transaction === transaction) {
        fn();
        return;
      }
      const cleanups = this.ydoc._transactionCleanups;
      this.batchReadContext =
        isNativeSceneReader(this) &&
        this.shadowProjectionComplete &&
        cleanups.length === 1 &&
        cleanups[0] === transaction
          ? {
              transaction,
              cursor: transaction.changed.keys(),
              seen: 0,
              directOnly: true,
            }
          : undefined;
      try {
        fn();
      } finally {
        this.batchReadContext = previous;
      }
    });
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
          node.id,
        );
        const yNode = buildNodeYMap(node, parentId ?? null, sysIndex, options);
        this.yNodes.set(node.id, yNode); // attach before nested-Y-type writes
        populateNestedYTypes(yNode, node);
        this.batchSiblings.record(parentId ?? null, node.id, sysIndex, yNode);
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

  /** New parent identity makes existing unique index values reusable: their
   * meaning is parent-local, and no peer could have inserted into this parent
   * before this transaction. Later inserts retain normal jittered allocation. */
  addNodeWithReparentedChildren(
    node: BaseNode,
    parentId: string | null,
    index: number | undefined,
    orderedChildIds: readonly string[],
    options?: AddNodeOptions,
  ): void {
    // Projected adapters may inherit this method while overriding their writes.
    // Only the exact native receiver may reach raw Yjs storage.
    if (!isNativeSceneWriter(this)) {
      this.batchUpdate(() => {
        this.addNode(node, parentId, index, options);
        for (const id of orderedChildIds) this.moveNode(id, node.id);
      });
      return;
    }
    this.assertNotNotifying('addNodeWithReparentedChildren');
    if (this.yNodes.has(node.id))
      throw new Error(`Container id "${node.id}" already exists`);
    // A deleted/recreated identity may already be known by a peer. Yjs keeps
    // its map-key tombstone, so that case uses ordinary allocation as well.
    const indices =
      !this.yNodes._map.has(node.id) &&
      new Set(orderedChildIds).size === orderedChildIds.length
        ? sortedReusableIndices(
            orderedChildIds.map(
              (id) => this.yNodes.get(id)?.get(SYS_INDEX) as string | undefined,
            ),
          )
        : null;
    this.batchUpdate(() => {
      this.addNode(node, parentId, index, options);
      for (let i = 0; i < orderedChildIds.length; i += 1) {
        const id = orderedChildIds[i]!;
        const child = this.yNodes.get(id);
        if (!child) continue;
        if (indices === null) this.moveNode(id, node.id);
        else {
          const currentId = child.get(SYS_ID);
          if (
            typeof currentId === 'string' &&
            typeof child.get(SYS_TYPE) === 'string'
          )
            this.prepareHierarchyWrite({ id: currentId }, node.id);
          this.writeNodeParent(id, child, node.id, indices[i]!);
        }
      }
    });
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
        const currentId = yNode.get(SYS_ID);
        if (
          typeof currentId === 'string' &&
          typeof yNode.get(SYS_TYPE) === 'string'
        )
          this.prepareHierarchyWrite({ id: currentId }, newParentId);
        const sysIndex = this.batchSiblings.computeIndexAt(newParentId, index);
        this.writeNodeParent(id, yNode, newParentId, sysIndex);
      });
    });
  }

  private writeNodeParent(
    id: string,
    yNode: Y.Map<unknown>,
    newParentId: string | null,
    sysIndex: string,
  ): void {
    const oldParentId = (yNode.get(SYS_PARENT_ID) as string | null) ?? null;
    // Always write both cells, even if a reused key equals its old value:
    // the reparent action must own both writes for undo and CRDT conflicts.
    yNode.set(SYS_PARENT_ID, newParentId);
    yNode.set(SYS_INDEX, sysIndex);
    this.batchSiblings.drop(oldParentId, id);
    this.batchSiblings.drop(newParentId, id);
    this.batchSiblings.record(newParentId, id, sysIndex, yNode);
    this.invalidateProjectedSiblings();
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

  /** Invalidate a multi-node snapshot once after an intersecting graph batch. */
  subscribeNodes(nodeIds: Iterable<string>, cb: () => void): () => void {
    return this.subscriptions.subscribeNodes(nodeIds, cb);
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
    const batch = measureDevWork(
      'scene.scan-events',
      () => scanObserverJournal(events, this.yNodes, this.shadow),
      () => ({ events: events.length }),
    );
    if (batch.empty) return;
    devTrace('scene-graph.observer-batch.begin', () => ({
      graphId: this.debugId,
      nodeOps: [...batch.rowsById].map(([id, c]) => [id, c.op]),
      touched: [...batch.rowsById].flatMap(([id, change]) =>
        change.touched === undefined
          ? []
          : [
              [
                id,
                typeof change.touched === 'string'
                  ? [change.touched]
                  : typeof change.touched === 'symbol'
                    ? []
                    : [...change.touched],
              ],
            ],
      ),
      parentChanges: batch.parentRows.map(({ id }) => id),
      yNodeCount: this.yNodes.size,
      versionBefore: this.versionCounter,
      structuralVersionBefore: this.structuralCounter,
    }));

    this.isNotifying = true;
    try {
      const cleanups = this.ydoc._transactionCleanups;
      const canReuseShadow =
        cleanups.length === 1 && cleanups[0] === transaction;
      const hierarchyChanged =
        !canReuseShadow ||
        events.some(
          (event) =>
            event.target === this.yNodes ||
            (event.path.length === 1 &&
              event instanceof Y.YMapEvent &&
              event.keysChanged.has(SYS_PARENT_ID)),
        );
      const appendedHierarchy =
        hierarchyChanged && canReuseShadow
          ? this.classifyHierarchyAppend(batch)
          : null;
      const previousParents =
        hierarchyChanged && appendedHierarchy === null
          ? new Map([...this.shadow].map(([id, node]) => [id, node.parentId]))
          : undefined;
      const shadowSummary = measureDevWork(
        'scene.shadow-rebuild',
        () => {
          try {
            // A preceding observer can enqueue canonical writes whose event
            // keys are absent from this batch. Reuse only when this is the
            // sole transaction awaiting cleanup and publication.
            return this.applyShadowChanges(batch, canReuseShadow);
          } catch (error) {
            // Do not reuse a pre-batch projection after canonical writes
            // have survived a rejected observer. Preserve the original
            // exceptional publication behavior; do not guess missed hooks.
            this.shadowProjectionComplete = false;
            throw error;
          } finally {
            // Keep departed endpoints even when a later decoder rejects the
            // batch. Polling readers recover from the already-applied topology;
            // node hooks and subscribers still describe actual node writes.
            if (!this.destroyed) {
              if (previousParents)
                this.applyHierarchyProjection(batch, previousParents);
              else if (appendedHierarchy === 'project') {
                const appended = new Map<string, SceneNodeSnapshot>();
                for (const [id, row] of batch.rowsById) {
                  if (row.op !== 'added') continue;
                  const node = this.shadow.get(id);
                  if (node) appended.set(id, node);
                }
                this.applyHierarchyProjection(batch, new Map(), appended);
              }
              this.recordHierarchyChanges(batch);
            }
          }
        },
        () => ({
          graphId: this.debugId,
          nodes: batch.rowsById.size,
          touched: batch.touchedCount,
          parents: batch.parentsAffected.size,
        }),
      );
      // Teardown during canonical decoding remains terminal.
      if (this.destroyed) return;
      measureDevWork(
        'scene.invalidate',
        () => this.invalidateCaches(batch, shadowSummary),
        () => ({
          graphId: this.debugId,
          nodes: batch.rowsById.size,
          touched: batch.touchedCount,
          parents: batch.parentsAffected.size,
        }),
      );
      measureDevWork(
        'scene.hooks',
        () => this.fireHooks(batch, shadowSummary.hasStructural),
        () => ({
          graphId: this.debugId,
          nodes: batch.rowsById.size,
          touched: batch.touchedCount,
          parents: batch.parentsAffected.size,
        }),
      );
      measureDevWork(
        'scene.notify-subscribers',
        () =>
          this.subscriptions.fanOut(
            batch,
            this.recentChanges.currentBatch(),
            (id) => this.shadow.get(id),
            (pid) => this.nodeIndex.sortedChildIdsOf(pid),
            shadowSummary.hasStructural,
            causal,
          ),
        () => ({ nodes: batch.rowsById.size }),
      );
      devTrace('scene-graph.observer-batch.applied', () => ({
        graphId: this.debugId,
        nodeOps: [...batch.rowsById].map(([id, c]) => [id, c.op]),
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

  /** Old canonical parent links cannot point into newly added nodes. With no
   * removal/replacement/reparent, only the appended forest needs projection.
   * Old orphans/cycle cuts still require the complete deterministic projection.
   */
  private classifyHierarchyAppend(
    batch: ObserverJournal,
  ): 'canonical' | 'project' | null {
    if (this.hasProjectedParentLinks) return null;
    let result: 'canonical' | 'project' = 'canonical';
    for (const [id, row] of batch.rowsById) {
      if (row.op === 'touched' && !row.parentChanged) continue;
      if (row.op !== 'added') return null;
      const parentId = this.yNodes.get(id)?.get(SYS_PARENT_ID);
      if (parentId === null) continue;
      if (
        typeof parentId !== 'string' ||
        parentId === id ||
        !this.shadow.has(parentId)
      )
        result = 'project';
    }
    return result;
  }

  /** Phase 1 — rebuild shadow cache + byParent index per NodeOp. */
  private applyShadowChanges(
    batch: ObserverJournal,
    canReuseShadow: boolean,
  ): ShadowChangeSummary {
    let xyMetadata = canReuseShadow && batch.rowsById.size > 0;
    let hasStructural = false;
    for (const [id, change] of batch.rowsById) {
      const { op, touched: prefixes, positionOnly: precision } = change;
      // Same metadata predicate formerly evaluated by invalidateCaches.
      // Classify even missing/malformed nodes; successful publication decides
      // completeness only after the entire apply pass finishes.

      if (op !== 'touched' || prefixes !== 'transform' || precision !== true)
        xyMetadata = false;
      if (op === 'added' || op === 'removed' || op === 'recreated')
        hasStructural = true;
      switch (op) {
        case 'removed': {
          const prev = this.shadow.get(id);
          if (prev) {
            this.removedShadows.set(id, prev);
            this.nodeIndex.indexRemove(id, prev.parentId ?? null);
          }
          this.shadow.delete(id);
          this.recentChanges.recordChanged(id, true);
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
            this.recentChanges.recordChanged(id, true);
            break;
          }
          const node = rebuildShadow(yNode);
          if (this.destroyed) return { xyMetadata: false, hasStructural };
          if (!node) {
            this.shadowProjectionComplete = false;
            this.recentChanges.recordChanged(id, true);
            break;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id, true);
          // Fresh sys:index written; invalidate parent's sort cache.
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'added': {
          const yNode = this.yNodes.get(id);
          if (!yNode) continue;
          const node = rebuildShadow(yNode);
          if (this.destroyed) return { xyMetadata: false, hasStructural };
          if (!node) {
            this.shadowProjectionComplete = false;
            continue;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id, true);
          // Fresh sys:index written; invalidate parent's sort cache.
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'touched': {
          const yNode = this.yNodes.get(id);
          if (!yNode) continue;
          const prev = this.shadow.get(id);
          const fullUpdate = change.fullUpdate;
          const positionOnly =
            canReuseShadow &&
            this.shadowProjectionComplete &&
            prev !== undefined &&
            !fullUpdate &&
            prefixes === 'transform' &&
            precision === true;
          const next = !canReuseShadow
            ? rebuildShadow(yNode)
            : positionOnly
              ? rebuildPositionShadow(yNode, prev)
              : rebuildObserverShadow(yNode, prev, prefixes);
          if (this.destroyed) return { xyMetadata: false, hasStructural };
          if (!next) {
            this.shadowProjectionComplete = false;
            continue;
          }
          // Parent intent is projected after the complete batch, including
          // queued writes and indirect cycle/orphan consequences. Retain the
          // indexed effective link until that single publication boundary.
          this.shadow.set(
            id,
            prev && next.parentId !== prev.parentId
              ? publishNodeSnapshot({ ...next, parentId: prev.parentId })
              : next,
          );
          this.recentChanges.recordObserverTouchedChange(
            id,
            prefixes,
            !canReuseShadow && precision === true ? false : precision,
            fullUpdate,
          );
          break;
        }
        default:
          assertNever(op);
      }
    }
    return { xyMetadata, hasStructural };
  }

  /** Propagate indirect parent changes (cycle cuts, orphans and arrivals) too. */
  private applyHierarchyProjection(
    batch: ObserverJournal,
    previousParents: ReadonlyMap<string, string | null>,
    projectionNodes: ReadonlyMap<string, SceneNodeSnapshot> = this.shadow,
  ): void {
    const parents = projectParentLinks(
      projectionNodes,
      (id) => this.yNodes.get(id)?.get(SYS_PARENT_ID),
      (id) => this.shadow.has(id),
    );
    this.hasProjectedParentLinks = false;
    for (const row of batch.reparentRows) row.reparentQueued = false;
    batch.reparentRows.length = 0;
    for (const [id, node] of projectionNodes) {
      const parentId = parents.get(id) ?? null;
      if (this.yNodes.get(id)?.get(SYS_PARENT_ID) !== parentId)
        this.hasProjectedParentLinks = true;
      if (node.parentId !== parentId) {
        this.nodeIndex.indexMove(id, node.parentId, parentId);
        this.shadow.set(id, publishNodeSnapshot({ ...node, parentId }));
      }
      const previousParentId = previousParents.get(id);
      const op = batch.rowsById.get(id)?.op;
      if (op === 'added' || op === 'recreated')
        batch.parentsAffected.add(parentId);
      if (previousParentId === undefined || previousParentId === parentId)
        continue;
      batch.parentsAffected.add(previousParentId);
      batch.parentsAffected.add(parentId);
      queueProjectedObserverReparent(batch, id, previousParentId, parentId);
      this.recentChanges.recordFullChange(id);
    }
  }

  /** Phase 1b — bump counters, drop stale caches. parentsAffected is computed
   *  up front in `scanEvents` (phase purity: scan computes, apply applies). */
  private invalidateCaches(
    batch: ObserverJournal,
    summary: ShadowChangeSummary,
  ): void {
    this.versionCounter++;
    const xyOnly =
      this.shadowProjectionComplete &&
      batch.fullUpdateCount === 0 &&
      summary.xyMetadata;
    if (!xyOnly) this.nonPositionCounter++;
    if (summary.hasStructural || batch.parentRows.length)
      this.structuralCounter++;

    // Invalidate cached views before fan-out.
    this.nodeIndex.invalidateAllNodes();
    for (const pid of batch.parentsAffected)
      this.nodeIndex.invalidateSortedChildren(pid);
    for (const pid of batch.parentsWithReorder)
      this.nodeIndex.invalidateSortedChildren(pid);
  }

  private recordHierarchyChanges(batch: ObserverJournal): void {
    for (const parents of [batch.parentsAffected, batch.parentsWithReorder]) {
      for (const id of parents) {
        if (
          id === null ||
          !this.shadow.has(id) ||
          (parents === batch.parentsWithReorder &&
            batch.parentsAffected.has(id))
        )
          continue;
        this.recentChanges.recordHierarchyChange(id);
      }
    }
  }

  /** Phase 2 — fire lifecycle hooks. */
  private fireHooks(batch: ObserverJournal, hasStructural: boolean): void {
    const hooks = this.hooks;
    if (!hooks) return;
    const publish = () => {
      const previous = this.hookPublicationVersion;
      this.hookPublicationVersion = this.versionCounter;
      try {
        this.fireNodeHooks(batch, hooks, hasStructural);
      } finally {
        this.hookPublicationVersion = previous;
      }
    };
    if (hooks.withBatch) {
      safeCall('[SceneGraph] hook batch publication failed', () =>
        hooks.withBatch?.(publish),
      );
    } else {
      publish();
    }
  }

  private fireNodeHooks(
    batch: ObserverJournal,
    hooks: NodeLifecycleHooks,
    hasStructural: boolean,
  ): void {
    // Order matters for index-maintaining hooks (e.g. BindingIndex): for a
    // `recreated` node, the fresh shadow has the new bindings and the
    // removedShadow has the old. If `onNodeAdded` fires first (tracking new)
    // and `onNodeRemoved` fires second (untracking old), the common case of
    // "same paths before+after" produces track→untrack = empty index. Fire
    // removes first so a recreated node ends up net-tracked.
    if (hasStructural) {
      for (const [id, { op }] of batch.rowsById) {
        if (op === 'removed' || op === 'recreated') {
          const prev = this.removedShadows.get(id);
          if (prev) {
            safeCall(`[SceneGraph] onNodeRemoved hook failed for ${id}`, () =>
              hooks.onNodeRemoved?.(id, prev),
            );
          }
        }
      }
      for (const [id, { op }] of batch.rowsById) {
        if (op === 'added' || op === 'recreated') {
          const n = this.shadow.get(id);
          if (n) {
            safeCall(`[SceneGraph] onNodeAdded hook failed for ${id}`, () =>
              hooks.onNodeAdded?.(n),
            );
          }
        }
      }
    }
    for (const [id, change] of batch.rowsById) {
      if (change.touched === undefined) continue;
      const prefixes = change.touched;
      // Recreated/added nodes get a full rebuild via onNodeAdded above; skip
      // component callbacks for them (the fresh node is fully new to subscribers).
      const op = change.op;
      if (op === 'recreated' || op === 'added') continue;
      if (op === 'touched' && change.fullUpdate) {
        try {
          hooks.onNodeMetadataChanged?.(id);
        } catch (err) {
          console.error(
            `[SceneGraph] onNodeMetadataChanged hook failed for ${id}`,
            err,
          );
        }
      }
      if (typeof prefixes === 'string') {
        fireComponentHook(hooks, id, prefixes);
      } else if (typeof prefixes !== 'symbol') {
        for (const p of prefixes) fireComponentHook(hooks, id, p);
      }
    }
    for (const { id, previousParentId, parentId, op } of batch.reparentRows) {
      if (op === 'recreated' || op === 'added') continue;
      safeCall(`[SceneGraph] onNodeReparented hook failed for ${id}`, () =>
        hooks.onNodeReparented?.(id, previousParentId, parentId),
      );
    }
  }
}

function fireComponentHook(
  hooks: NodeLifecycleHooks,
  id: string,
  prefix: keyof NodeComponents,
): void {
  try {
    hooks.onComponentChanged?.(id, prefix);
  } catch (err) {
    console.error(
      `[SceneGraph] onComponentChanged hook failed for ${id}.${prefix}`,
      err,
    );
  }
}

const nativeSceneReadMethods = {
  getNode: SceneGraph.prototype.getNode,
  getAllNodes: SceneGraph.prototype.getAllNodes,
  getVersion: SceneGraph.prototype.getVersion,
  getNonPositionVersion: SceneGraph.prototype.getNonPositionVersion,
  hasCompleteShadowProjection: SceneGraph.prototype.hasCompleteShadowProjection,
  getDescendants: SceneGraph.prototype.getDescendants,
  getChildIds: SceneGraph.prototype.getChildIds,
  getChildIdsLive: SceneGraph.prototype.getChildIdsLive,
  getParent: SceneGraph.prototype.getParent,
  getAncestors: SceneGraph.prototype.getAncestors,
};

function hasUnchangedNativeMethods(
  graph: object,
  methods: Readonly<Record<string, unknown>>,
): boolean {
  for (const name of Object.keys(methods)) {
    if (Object.getOwnPropertyDescriptor(graph, name) !== undefined)
      return false;
    if (
      Object.getOwnPropertyDescriptor(SceneGraph.prototype, name)?.value !==
      methods[name]
    )
      return false;
  }
  return true;
}

function isNativeSceneReader(graph: object): graph is SceneGraph {
  // WeakSet.has does not execute Proxy traps. Inspect descriptors only after
  // exact native construction has been established, without invoking getters.
  return (
    nativeSceneReaders.has(graph) &&
    Object.getPrototypeOf(graph) === SceneGraph.prototype &&
    hasUnchangedNativeMethods(graph, nativeSceneReadMethods)
  );
}

function transformScalarKey(
  field: 'x' | 'y' | 'width' | 'height',
): string | undefined {
  return field === 'x'
    ? TRANSFORM_X
    : field === 'y'
      ? TRANSFORM_Y
      : field === 'width'
        ? TRANSFORM_WIDTH
        : field === 'height'
          ? TRANSFORM_HEIGHT
          : undefined;
}

const nativeTransformWriteMethods = {
  batchUpdate: SceneGraph.prototype.batchUpdate,
  updateComponent: SceneGraph.prototype.updateComponent,
};

const nativeSceneWriteMethods = {
  addNode: SceneGraph.prototype.addNode,
  moveNode: SceneGraph.prototype.moveNode,
  batchUpdate: SceneGraph.prototype.batchUpdate,
};

const nativePreparedWriteMethods = {
  ...nativeSceneWriteMethods,
  getRootIds: SceneGraph.prototype.getRootIds,
  getNodeNames: SceneGraph.prototype.getNodeNames,
  addNodeWithReparentedChildren:
    SceneGraph.prototype.addNodeWithReparentedChildren,
  updateComponent: SceneGraph.prototype.updateComponent,
  removeNodeOnly: SceneGraph.prototype.removeNodeOnly,
};

function isNativeSceneWriter(graph: SceneGraph): boolean {
  return (
    isNativeSceneReader(graph) &&
    hasUnchangedNativeMethods(graph, nativeSceneWriteMethods)
  );
}

const originalNativeRevision = SceneGraph.readNativeRevision;
const originalNativeHookPublication = SceneGraph.readNativeHookPublication;

/** Engine-owned guard: a later import cannot capture a replaced capability. */
export function readNativeHookPublication(graph: object): number | undefined {
  return Object.getOwnPropertyDescriptor(
    SceneGraph,
    'readNativeHookPublication',
  )?.value === originalNativeHookPublication
    ? originalNativeHookPublication(graph)
    : undefined;
}

/** Closed ownership query: a replaced static capability declines without
 * invoking accessors. Consumers share the same closed native read boundary. */
export function readPublishedNativeRevision(
  graph: object,
): ReturnType<typeof SceneGraph.readNativeRevision> {
  return Object.getOwnPropertyDescriptor(SceneGraph, 'readNativeRevision')
    ?.value === originalNativeRevision
    ? originalNativeRevision(graph)
    : null;
}

const originalNativeTransformWriteToken =
  SceneGraph.readNativeTransformWriteToken;

/** Closed per-field provenance. Missing/foreign/replaced capabilities decline. */
export function readNativeTransformWriteToken(
  graph: object,
  nodeId: string,
  field: 'x' | 'y' | 'width' | 'height',
): NativeTransformWriteToken | undefined {
  return Object.getOwnPropertyDescriptor(
    SceneGraph,
    'readNativeTransformWriteToken',
  )?.value === originalNativeTransformWriteToken
    ? originalNativeTransformWriteToken(graph, nodeId, field)
    : undefined;
}

const originalNativeTransformWriteMatch =
  SceneGraph.matchesNativeTransformWriteToken;

/** Native field lineage is a closed capability, just like its live token read. */
export function matchesNativeTransformWriteToken(
  graph: object,
  nodeId: string,
  field: 'x' | 'y' | 'width' | 'height',
  token: NativeTransformWriteToken,
): boolean {
  return (
    Object.getOwnPropertyDescriptor(
      SceneGraph,
      'matchesNativeTransformWriteToken',
    )?.value === originalNativeTransformWriteMatch &&
    Object.getOwnPropertyDescriptor(SceneGraph, 'readNativeTransformWriteToken')
      ?.value === originalNativeTransformWriteToken &&
    originalNativeTransformWriteMatch(graph, nodeId, field, token)
  );
}
