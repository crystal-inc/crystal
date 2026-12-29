import { visitSceneHierarchy } from './visitSceneHierarchy';
import type { PageComponentSources } from './ComponentIndexReader';
import {
  copyChangeFacts,
  scanEvents,
  type ObserverBatch,
} from './observerBatch';
import { prepareYjsSubtreeTransfer } from './yjsSubtreeTransfer';
import type {
  SceneChangeFact,
  SceneChangeSource,
  SceneChangeSourceClassifier,
} from './changeFacts';
/**
 * Yjs-backed SceneGraph adapter. Public API matches the prior
 * `@repo/engine/scene/SceneGraph` closely so consumers (renderer, hooks)
 * don't see the switch.
 *
 * Backing store: `ydoc.getMap<Y.Map<unknown>>(nodesMapName)`, one Y.Map per
 * node with prefixed keys (§3.4). POJO shadow cache (§4.3) keyed by node id
 * with structural sharing across component slots (§4.3.1).
 *
 * This class is the FACADE + observer-pipeline orchestrator: the public API,
 * the `shadow` read mirror, and the five-phase `observeDeep` pipeline. Each
 * state-slice concern is delegated to a collaborator with a disjoint writer-set:
 *
 *   - `NodeIndex`: `byParent` index + getAllNodes / sorted-children caches
 *   - `BatchSiblingAllocator`: `sys:index` allocation + batch sibling cache
 *   - `RecentChanges`: atomic dirty journal + independent metadata reads
 *   - `SubscriptionHub`: subscriber sets + phase-5 fan-out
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
  SceneGraphLike,
  CollectionKey,
  CollectionItem,
  UpdateComponentOptions,
  SceneGraphCausalSubscription,
} from './SceneGraphLike';
import type { NodeLifecycleHooks } from './NodeLifecycleHooks';
import { transact } from '../crdt/transact';
import {
  activeTransaction,
  hasUnpublishedTransactions,
  isEngineTransaction,
  isSoleUnpublishedTransaction,
} from '../crdt/yjsTransactions';
import {
  rebuildShadow,
  rebuildPositionShadow,
  rebuildNodePlacement,
} from './shadow';
import { SceneTransaction } from './SceneTransaction';
import type { TextBodyEventEffect } from './textBodyEvents';
import { placementOfNode, type NodePlacement } from './nodePlacement';
import {
  affectsHierarchy,
  preservesCanonicalForest,
  projectParentLinks,
  removalOrphansNone,
} from './hierarchyProjection';
import {
  readHierarchyIndex,
  readHierarchyParent,
  writeHierarchyPlacement,
} from './hierarchyPlacement';
import {
  buildNodeYMap,
  clearComponent,
  populateNestedYTypes,
  writeComponentPartial,
} from './nodeWrites';
import {
  clearCollectionItemField as clearCollectionItemFieldIn,
  collectionItemIdAt,
  ensureCollectionItemId as ensureCollectionItemIdIn,
  insertCollectionItem as insertCollectionItemIn,
  readCollectionItem,
  removeCollectionItem as removeCollectionItemIn,
  replaceCollectionItems as replaceCollectionItemsIn,
  updateCollectionItem as updateCollectionItemIn,
} from './collectionItems';
import { NodeIndex } from './NodeIndex';
import { SceneShadow } from './SceneShadow';
import { LayeredMap } from '../collections/LayeredMap';
import { sortChildEntries } from './childOrder';
import { BatchSiblingAllocator } from './BatchSiblingAllocator';
import { RecentChanges, type RecentNodeChange } from './RecentChanges';
import { SubscriptionHub } from './SubscriptionHub';
import { storedTextBody, textBodyAccess } from './textBodyAccess';
import {
  convertLegacyTextBody,
  nodeTextBodyCarrier,
  isTextBodyCarrier,
  textBodyStoreFor,
  TEXT_BODY_MIGRATION_ORIGIN,
  type TextBodyCarrier,
} from './textBodyStore';
import {
  editDetachedTextBody,
  type TextBodyHandle,
} from '../nodes/text/textBody';
import {
  COMPONENT_PROPERTIES,
  SYS_ID,
  INSTANCE_COMPONENT_SET_ID,
  SYS_NAME,
  SYS_TYPE,
  TEXT_BODY,
  TEXT_DOC,
  TRANSFORM_X,
  TRANSFORM_Y,
  TRANSFORM_WIDTH,
  TRANSFORM_HEIGHT,
} from './keys';
import { indexAfter } from '../crdt/FractionalIndex';
import {
  restoredWriteOf,
  writeCoordinate,
} from '../crdt/restoredPropertyLineage';
import { IS_DEV } from '../utils/env';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { readInstanceRootNameOverride } from './instanceOverrideRecords';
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
  /** Who made the change, as classified by the owning document. */
  readonly source: SceneChangeSource;
  /** What changed, in the engine's semantic vocabulary (`./changeFacts`). */
  readonly facts: readonly SceneChangeFact[];
}
export type CausalAllListener = (
  dirtyIds: ReadonlySet<string>,
  batch: SceneGraphCausalBatchInfo,
) => void;
export type AllListener = (
  dirtyIds: ReadonlySet<string>,
  batch: SceneGraphBatchInfo,
) => void;

const POSITION_ONLY_HOOK_FACTS = { positionOnly: true } as const;

const REMOTE_SOURCE: SceneChangeSource = { kind: 'remote' };
const OWN_AUTHORED_SOURCE: SceneChangeSource = { kind: 'local-authored' };
const LOCAL_DERIVED_SOURCE: SceneChangeSource = { kind: 'local-derived' };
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

  private readonly shadow = new SceneShadow();
  // Precise reuse requires a fully hydrated canonical projection. Yjs keeps
  // writes after an observer rejects them, so any failed/null rebuild revokes
  // that proof for this owner. Only fresh hydration can establish it again.
  private shadowProjectionComplete = true;
  private readonly removedShadows = new Map<string, BaseNode>();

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
  // Writes made through this graph since the open transaction began; reads in
  // that transaction answer from the committed shadow plus this overlay.
  private pending: SceneTransaction | null = null;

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
      yNodes,
      this.nodeIndex,
      () => this.openTransaction(),
      () => this.liveParents(),
      () => {
        if (this.hasProjectedParentLinks || !this.shadowProjectionComplete)
          return false;
        const state = this.readState();
        return (
          state === null ||
          (state !== LIVE_READ &&
            !state.hasStructuralWrites &&
            !state.hasPlacementWrites &&
            !state.requiresProjection)
        );
      },
    );
    devTrace('scene-graph.created', () => ({
      graphId: this.debugId,
      graph: devTraceObjectId(this, 'graph'),
      initialYNodeCount: yNodes.size,
    }));

    this.yNodes.forEach((yNode, id) => {
      const node = rebuildShadow(yNode);
      if (!node) {
        this.shadowProjectionComplete = false;
        return;
      }
      this.shadow.set(id, node);
    });
    this.indexHydratedHierarchy();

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
  static readNativeRevision(graph: SceneGraphLike): {
    readonly version: number;
    readonly nonPositionVersion: number;
    readonly complete: boolean;
  } | null {
    if (!isNativeSceneReader(graph)) return null;
    if (
      graph.destroyed ||
      graph.isNotifying ||
      activeTransaction(graph.ydoc) !== null
    )
      return null;
    return {
      version: graph.versionCounter,
      nonPositionVersion: graph.nonPositionCounter,
      complete: graph.shadowProjectionComplete,
    };
  }

  /** Index the freshly hydrated shadow as the rooted forest
   *  `projectParentLinks` defines. Its first step (missing, non-string and
   *  self parents become roots) is applied here directly. Once that is done
   *  a forest whose every node is reachable from a root contains no cycle, so
   *  the projection would return exactly these links; only a document that
   *  fails the reachability count pays for the full projection's maps. */
  private indexHydratedHierarchy(): void {
    for (const [id, node] of this.shadow) {
      const raw: unknown = node.parentId;
      const parentId =
        typeof raw === 'string' && raw !== id && this.shadow.has(raw)
          ? raw
          : null;
      if (raw !== parentId) {
        this.hasProjectedParentLinks = true;
        this.shadow.set(id, { ...node, parentId });
      }
      this.nodeIndex.indexAdd(id, parentId);
    }
    if (this.nodeIndex.countReachableFromRoots() === this.shadow.size) return;
    const parents = projectParentLinks(this.shadow);
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId === parentId) continue;
      this.hasProjectedParentLinks = true;
      this.nodeIndex.indexMove(id, node.parentId, parentId);
      this.shadow.set(id, { ...node, parentId });
    }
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
      Object.getPrototypeOf(graph) !== SceneGraph.prototype ||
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
    // A history restoration (undo / redo) re-writes the value it brings back
    // and records which write that was: follow those links back from the
    // current write. An independent write of the same value has no link.
    {
      const key = transformScalarKey(field);
      const current =
        key === undefined ? undefined : graph.yNodes.get(nodeId)?._map.get(key);
      const visited = new Set<string>();
      let restored =
        current && !current.deleted
          ? restoredWriteOf(graph.ydoc, current.id)
          : undefined;
      while (restored !== undefined) {
        const coordinate = writeCoordinate(restored);
        if (coordinate === token) return true;
        if (visited.has(coordinate)) break;
        visited.add(coordinate);
        restored = restoredWriteOf(graph.ydoc, restored);
      }
    }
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

  /** Detach the Yjs observer and clear all listeners, shadows, and caches.
   *  Call when the owning page is removed so the SceneGraph can be GC'd. */
  destroy(): void {
    nativeSceneReaders.delete(this);
    this.destroyed = true;
    this.pending?.dispose();
    this.pending = null;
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

  /**
   * Install the document layer's change-source classifier. Without one, a
   * standalone graph classifies its own writes (its constructor origin) as
   * `local-authored`, other local writes as `local-derived`, and received
   * updates as `remote`.
   */
  setChangeSourceClassifier(
    classifier: SceneChangeSourceClassifier | null,
  ): void {
    this.classifySource = classifier ?? this.classifyOwnWrites;
  }

  private componentSources: PageComponentSources | null = null;

  /**
   * Connect placement validation to the document's component source index.
   */
  setComponentSources(lookup: PageComponentSources | null): void {
    this.componentSources = lookup;
  }

  getComponentSources(): PageComponentSources | null {
    return this.componentSources;
  }

  private readonly classifyOwnWrites: SceneChangeSourceClassifier = ({
    local,
    origin,
  }) =>
    !local
      ? REMOTE_SOURCE
      : origin === this.origin
        ? OWN_AUTHORED_SOURCE
        : LOCAL_DERIVED_SOURCE;
  private classifySource: SceneChangeSourceClassifier = this.classifyOwnWrites;

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  // --- Text bodies (contract on `SceneGraphLike`) ---

  private readonly textBodies = textBodyAccess((id) =>
    storedTextBody(this.yNodes, id),
  );
  readonly readTextBody = this.textBodies.readTextBody;
  readonly getTextBodyRevision = this.textBodies.getTextBodyRevision;
  readonly textBodyFragment = this.textBodies.textBodyFragment;

  /**
   * Edit a node's body in place. A body document is edited in one body
   * transaction whose update joins the open workspace transaction (see
   * `textBodyStore.ts`); a legacy nested body is first converted into one,
   * inside the same transaction.
   */
  readonly editTextBody = (
    nodeId: string,
    edit: (body: TextBodyHandle) => void,
  ): boolean => {
    const yNode = this.yNodes.get(nodeId);
    if (!yNode) return false;
    if (
      !nodeTextBodyCarrier(yNode) &&
      !(yNode.get(TEXT_DOC) instanceof Y.XmlFragment)
    )
      return false;
    let edited = false;
    // Joins the caller's transaction; outside one it is written as every
    // other write through this graph is.
    transact(this.ydoc, this.origin, () => {
      const carrier =
        nodeTextBodyCarrier(yNode) ?? this.convertTextBody(nodeId, yNode);
      if (!carrier) return;
      textBodyStoreFor(this.ydoc).edit(
        carrier,
        (fragment) => editDetachedTextBody(fragment, edit),
        this.origin,
      );
      edited = true;
    });
    return edited;
  };

  /**
   * Give a legacy node its own body document now, before an editor binds to
   * the body (`textBodyFragment`). The conversion is a storage migration, not
   * an edit: it is written with an untracked origin, so it never becomes an
   * undo entry of its own. True when the node has a body document afterwards.
   */
  ensureTextBodyDocument(nodeId: string): boolean {
    const yNode = this.yNodes.get(nodeId);
    if (!yNode) return false;
    if (nodeTextBodyCarrier(yNode)) return true;
    if (!(yNode.get(TEXT_DOC) instanceof Y.XmlFragment)) return false;
    let converted = false;
    transact(this.ydoc, TEXT_BODY_MIGRATION_ORIGIN, () => {
      converted = this.convertTextBody(nodeId, yNode) !== null;
    });
    return converted;
  }

  private convertTextBody(
    nodeId: string,
    yNode: Y.Map<unknown>,
  ): TextBodyCarrier | null {
    const carrier = convertLegacyTextBody(yNode, nodeId);
    if (carrier) this.noteComponentWrite(nodeId, 'text');
    return carrier;
  }

  // --- Reads ---
  //
  // Outside a transaction, and while observers publish, every read answers
  // from the committed shadow. Inside one, `readState()` chooses:
  //
  //   - the open `SceneTransaction`: the engine opened the transaction, it is
  //     the only one awaiting publication, and the shadow is complete. A read
  //     answers from the committed shadow plus the writes this graph recorded,
  //     re-decoding only what is pending.
  //   - `LIVE_READ`, the documented fallback for writes this graph did not
  //     record: a transaction Yjs or a library opened itself (Undo/Redo, an
  //     applied update, a ProseMirror binding), one queued behind an earlier
  //     unpublished transaction, or an incomplete shadow. Every read decodes
  //     the store directly and projects the whole hierarchy.

  getNode(id: string): BaseNode | undefined {
    const state = this.readState();
    return state === null
      ? this.shadow.get(id)
      : this.transactionNode(state, id);
  }

  getNodePlacement(id: string): NodePlacement | undefined {
    const state = this.readState();
    if (state === null) return placementOfNode(this.shadow.get(id));
    if (state === LIVE_READ || this.pendingHierarchy(state, id))
      return placementOfNode(this.transactionNode(state, id));
    // Inside a transaction a placement read is the caller's own copy, decoded
    // from the store: the committed transform is never handed out to mutate.
    const yNode = this.yNodes.get(id);
    const placement = yNode ? rebuildNodePlacement(yNode) : undefined;
    return placement
      ? { ...placement, parentId: this.shadow.get(id)?.parentId ?? null }
      : undefined;
  }

  getNodeLive(id: string): BaseNode | undefined {
    const state = this.readState();
    if (state !== null) return this.transactionNode(state, id);
    // Outside a transaction the store differs from the shadow only while a
    // transaction's observers are still publishing it.
    const yNode = this.yNodes.get(id);
    const node = yNode ? rebuildShadow(yNode) : null;
    return node
      ? { ...node, parentId: this.shadow.get(id)?.parentId ?? null }
      : undefined;
  }

  acquireNodeNames() {
    const tx = activeTransaction(this.ydoc);
    if (
      !this.shadowProjectionComplete ||
      (tx
        ? tx.changed.size !== 0 || !isSoleUnpublishedTransaction(this.ydoc, tx)
        : hasUnpublishedTransactions(this.ydoc))
    )
      return undefined;
    return this.shadow.acquireNodeNames();
  }

  *getNodeNames(): IterableIterator<string> {
    for (const yNode of this.yNodes.values()) {
      const authoredName = yNode.has(INSTANCE_COMPONENT_SET_ID)
        ? readInstanceRootNameOverride(yNode)
        : undefined;
      const name: unknown = authoredName ?? yNode.get(SYS_NAME);
      if (typeof name === 'string') yield name;
    }
  }

  getNodeCount(): number | undefined {
    return this.readState() === null ? this.shadow.size : undefined;
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    const state = this.readState();
    if (state === null) return this.nodeIndex.getAllNodes();
    if (state === LIVE_READ) return this.readLiveNodes();
    if (state.isEmpty) return this.nodeIndex.getAllNodes();
    const hierarchy = this.pendingHierarchy(state);
    if (!hierarchy || this.mergesPendingChildren(state)) {
      // Unwritten nodes keep their committed parent; only the written ones
      // are decoded, layered over the committed snapshot without copying it.
      const nodes = LayeredMap.over(this.nodeIndex.getAllNodes());
      for (const [id, write] of state.writes) {
        const node = this.decodePending(state, id);
        if (!node) {
          nodes.delete(id);
          continue;
        }
        const parentId =
          hierarchy && write.placement
            ? write.placement.parentId
            : (this.shadow.get(id)?.parentId ?? null);
        nodes.set(
          id,
          node.parentId === parentId ? node : { ...node, parentId },
        );
      }
      return nodes;
    }
    const parents = this.effectiveParents(state);
    const nodes = new Map<string, BaseNode>();
    const add = (id: string) => {
      const node = this.decodePending(state, id);
      if (!node) return;
      const parentId = parents.get(id) ?? null;
      nodes.set(id, node.parentId === parentId ? node : { ...node, parentId });
    };
    for (const id of this.shadow.keys()) add(id);
    for (const [id, write] of state.writes) {
      if (write.lifecycle === 'created' && !this.shadow.has(id)) add(id);
    }
    return nodes;
  }

  getRootIds(): readonly string[] {
    return this.getChildIds(null);
  }

  /**
   * Reference-stable id array outside writes; cached until structural change.
   * Inside a transaction it includes earlier writes in the same batch.
   */
  captureSettledChildOrder():
    ReadonlyMap<string | null, readonly string[]> | undefined {
    return this.readState() === null
      ? this.nodeIndex.captureChildOrder()
      : undefined;
  }

  getChildIds(parentId: string | null): readonly string[] {
    const state = this.readState();
    if (state === null) return this.nodeIndex.sortedChildIdsOf(parentId);
    if (state !== LIVE_READ && this.mergesPendingChildren(state)) {
      const committed = this.nodeIndex.sortedChildEntriesOf(parentId);
      return state.childEntriesOf(parentId, committed) === committed
        ? this.nodeIndex.sortedChildIdsOf(parentId)
        : state.childIdsOf(parentId, committed);
    }
    const entries = this.transactionChildEntries(state, parentId);
    return entries === this.nodeIndex.sortedChildEntriesOf(parentId)
      ? this.nodeIndex.sortedChildIdsOf(parentId)
      : entries.map(({ id }) => id);
  }

  /**
   * LIVE child ids of `parentId`, correct even when called mid-write-batch.
   * Same answer as {@link getChildIds}, which already reads through the open
   * transaction's pending writes.
   */
  getChildIdsLive(parentId: string | null): readonly string[] {
    return this.getChildIds(parentId);
  }

  /**
   * Sorted (id, fractional index) pairs for the children of `parentId`.
   * Outside a transaction this is the cached, reference-stable sorted index:
   * the `sys:index` values are those it was sorted by, so no Y.Map is read.
   */
  getChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[] {
    const state = this.readState();
    return state === null
      ? this.nodeIndex.sortedChildEntriesOf(parentId)
      : this.transactionChildEntries(state, parentId);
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
    const childIds = this.getChildIds(id);
    // Most nodes are leaves, and a bulk edit asks about every one it moved.
    if (childIds.length === 0) return out;
    visitSceneHierarchy(childIds, (childId) => {
      const child = this.getNode(childId);
      if (!child) return;
      out.push(child);
      return this.getChildIds(childId);
    });
    return out;
  }

  // --- Transaction reads ---

  /** `null`: read the committed shadow. See the Reads header. */
  private readState(): SceneTransaction | typeof LIVE_READ | null {
    // During observer fan-out phase 1 has already rebuilt the structural-
    // sharing shadow, so it remains the canonical subscriber view.
    if (this.isNotifying) return null;
    const transaction = activeTransaction(this.ydoc);
    if (transaction === null) return null;
    if (
      !this.shadowProjectionComplete ||
      !isEngineTransaction(transaction) ||
      !isSoleUnpublishedTransaction(this.ydoc, transaction)
    )
      return LIVE_READ;
    return this.overlayFor(transaction);
  }

  /** The overlay recording the open transaction, or `null` outside one. */
  private openTransaction(): SceneTransaction | null {
    const transaction = activeTransaction(this.ydoc);
    return transaction === null ? null : this.overlayFor(transaction);
  }

  private overlayFor(transaction: Y.Transaction): SceneTransaction {
    let pending = this.pending;
    if (pending?.token !== transaction) {
      pending?.dispose();
      pending = new SceneTransaction(transaction);
      this.pending = pending;
    }
    return pending;
  }

  /** The overlay a write inside `transact` records into. */
  private recordWrites(): SceneTransaction {
    return this.openTransaction()!;
  }

  private transactionNode(
    state: SceneTransaction | typeof LIVE_READ,
    id: string,
  ): BaseNode | undefined {
    const node = this.decodePending(state, id);
    if (!node) return undefined;
    if (state !== LIVE_READ && !this.pendingHierarchy(state, id)) {
      const parentId = this.shadow.get(id)?.parentId ?? null;
      return node.parentId === parentId ? node : { ...node, parentId };
    }
    return { ...node, parentId: this.chainParent(state, id) };
  }

  /** A node as it stands in the open transaction, its parent link
   * unprojected. Unwritten nodes are the committed shadow itself. */
  private decodePending(
    state: SceneTransaction | typeof LIVE_READ,
    id: string,
  ): BaseNode | null {
    if (state === LIVE_READ) {
      const yNode = this.yNodes.get(id);
      return yNode ? rebuildShadow(yNode) : null;
    }
    const write = state.writes.get(id);
    if (!write) return this.shadow.get(id) ?? null;
    const cached = state.decodedNode(id);
    if (cached !== undefined) return cached;
    let node: BaseNode | null = null;
    const yNode =
      write.lifecycle === 'removed' ? undefined : this.yNodes.get(id);
    if (yNode) {
      // Created, replaced or retyped nodes share nothing with the committed
      // node; otherwise only the written components are decoded again.
      const prev =
        write.lifecycle === 'created' || write.identity
          ? undefined
          : this.shadow.get(id);
      node = prev
        ? rebuildShadow(yNode, prev, write.components)
        : rebuildShadow(yNode);
    }
    state.rememberDecodedNode(id, node);
    return node;
  }

  /** Does `id` exist in the open transaction? */
  private liveNodeExists(
    state: SceneTransaction | typeof LIVE_READ,
    id: string,
  ): boolean {
    if (state === LIVE_READ) {
      const yNode = this.yNodes.get(id);
      return (
        !!yNode &&
        typeof yNode.get(SYS_ID) === 'string' &&
        typeof yNode.get(SYS_TYPE) === 'string'
      );
    }
    const write = state.writes.get(id);
    return write ? write.lifecycle !== 'removed' : this.shadow.has(id);
  }

  /** The node's raw parent link as it stands in the open transaction. */
  private rawParent(
    state: SceneTransaction | typeof LIVE_READ,
    id: string,
  ): unknown {
    const placement =
      state === LIVE_READ ? undefined : state.writes.get(id)?.placement;
    return placement
      ? placement.parentId
      : readHierarchyParent(this.yNodes.get(id));
  }

  /** A node's effective parent depends only on its ancestor chain. Avoid
   * projecting the scene for single-node reads inside bulk transactions. */
  private chainParent(
    state: SceneTransaction | typeof LIVE_READ,
    id: string,
  ): string | null {
    const chain = new Map<string, { readonly parentId: unknown }>();
    let current: string | null = id;
    while (current !== null && !chain.has(current)) {
      if (!this.liveNodeExists(state, current)) break;
      const parentId = this.rawParent(state, current);
      chain.set(current, { parentId });
      current = typeof parentId === 'string' ? parentId : null;
    }
    return projectParentLinks(chain).get(id) ?? null;
  }

  /** Effective parent of every live node in the open transaction (any
   * order). Cached on the overlay until its next write. */
  private effectiveParents(
    state: SceneTransaction,
  ): ReadonlyMap<string, string | null> {
    const cached = state.projectedParents();
    if (cached) return cached;
    const links = new Map<string, { readonly parentId: unknown }>();
    for (const id of this.shadow.keys()) {
      if (this.liveNodeExists(state, id))
        links.set(id, { parentId: this.rawParent(state, id) });
    }
    for (const [id, write] of state.writes) {
      if (write.lifecycle === 'created' && !links.has(id))
        links.set(id, { parentId: this.rawParent(state, id) });
    }
    const parents = projectParentLinks(links);
    state.rememberProjectedParents(parents);
    return parents;
  }

  /** Effective parent of every live node, in store order, including earlier
   * writes in the open transaction. */
  private liveParents(): ReadonlyMap<string, string | null> {
    const state = this.readState();
    const parents = new Map<string, string | null>();
    if (state === LIVE_READ) {
      for (const [id, node] of this.readLiveNodes())
        parents.set(id, node.parentId);
      return parents;
    }
    const projected =
      state !== null && this.pendingHierarchy(state)
        ? this.effectiveParents(state)
        : null;
    for (const [id] of this.yNodes) {
      if (
        state === null ? !this.shadow.has(id) : !this.liveNodeExists(state, id)
      )
        continue;
      parents.set(
        id,
        projected
          ? (projected.get(id) ?? null)
          : (this.shadow.get(id)?.parentId ?? null),
      );
    }
    return parents;
  }

  /**
   * Every committed link is the node's own, and every pending one was checked
   * when it was written (`prepareHierarchyWrite`), so a parent's children are
   * its committed ones less those that left, plus those that arrived: merged
   * by the transaction, never by projecting the whole scene.
   */
  private mergesPendingChildren(state: SceneTransaction): boolean {
    return (
      (state.hasPlacementWrites || state.hasStructuralWrites) &&
      !this.hasProjectedParentLinks &&
      this.shadowProjectionComplete &&
      !state.requiresProjection
    );
  }

  private transactionChildEntries(
    state: SceneTransaction | typeof LIVE_READ,
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[] {
    let parents: ReadonlyMap<string, string | null>;
    if (state === LIVE_READ) {
      parents = this.liveParents();
    } else {
      const committed = this.nodeIndex.sortedChildEntriesOf(parentId);
      if (!state.hasPlacementWrites && !state.hasStructuralWrites)
        return committed;
      if (this.mergesPendingChildren(state))
        return state.childEntriesOf(parentId, committed);
      if (!this.pendingHierarchy(state)) {
        // Only sibling indices moved: membership is the committed one.
        let reordered = false;
        const entries = committed.map((entry) => {
          const placement = state.writes.get(entry.id)?.placement;
          if (!placement) return entry;
          reordered = true;
          return { id: entry.id, index: placement.index };
        });
        return reordered ? sortChildEntries(entries) : committed;
      }
      parents = this.effectiveParents(state);
    }
    const entries: { id: string; index: string }[] = [];
    for (const [id, parent] of parents) {
      if (parent !== parentId) continue;
      const placement =
        state === LIVE_READ ? undefined : state.writes.get(id)?.placement;
      entries.push({
        id,
        index: placement
          ? placement.index
          : (readHierarchyIndex(this.yNodes.get(id)) ?? ''),
      });
    }
    return sortChildEntries(entries);
  }

  /** Every live node decoded from the store, parents projected over all. */
  private readLiveNodes(): Map<string, BaseNode> {
    const nodes = new Map<string, BaseNode>();
    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      if (node) nodes.set(id, node);
    }
    const parents = projectParentLinks(nodes, (id) =>
      readHierarchyParent(this.yNodes.get(id)),
    );
    for (const [id, node] of nodes) {
      const parentId = parents.get(id) ?? null;
      if (node.parentId !== parentId) nodes.set(id, { ...node, parentId });
    }
    return nodes;
  }

  /**
   * Has the open transaction changed the effective hierarchy: anywhere, or
   * (with `nodeId`) along that node's ancestor chain? Node creation and
   * removal always count; otherwise only a written parent link that differs
   * from the committed one does (see `writtenParentLinkMoved`).
   */
  private pendingHierarchy(state: SceneTransaction, nodeId?: string): boolean {
    if (state.hasStructuralWrites) return true;
    if (!state.hasPlacementWrites) return false;
    if (nodeId === undefined) {
      for (const [id, write] of state.writes) {
        if (
          write.placement &&
          this.writtenParentLinkMoved(id, write.placement.parentId)
        )
          return true;
      }
      return false;
    }
    // One node's effective parent can change only through its ancestor chain.
    // Canonical shadow links already form a forest; raw cut/orphan intent
    // needs cycle protection until its pending parent changes are projected.
    const visited = this.hasProjectedParentLinks ? new Set<string>() : null;
    let current: string | null = nodeId;
    while (current !== null && !visited?.has(current)) {
      visited?.add(current);
      if (!this.liveNodeExists(state, current)) break;
      const placement = state.writes.get(current)?.placement;
      if (placement && this.writtenParentLinkMoved(current, placement.parentId))
        return true;
      const parent: unknown = this.hasProjectedParentLinks
        ? this.rawParent(state, current)
        : this.shadow.get(current)?.parentId;
      current = typeof parent === 'string' ? parent : null;
    }
    return false;
  }

  /**
   * Did a placement written in the open transaction move the node? Every
   * placement write, a reorder included, restates the parent alongside the
   * index (see `./hierarchyPlacement`), so a written placement alone does not
   * mean the node moved. While no link is projected the shadow holds every
   * node's raw parent exactly, so an equal written parent is no hierarchy
   * change and a reorder keeps its sibling-only cost. Otherwise answer
   * conservatively.
   */
  private writtenParentLinkMoved(id: string, parentId: string | null): boolean {
    if (this.hasProjectedParentLinks || !this.shadowProjectionComplete)
      return true;
    const previous = this.shadow.get(id);
    return !previous || parentId !== previous.parentId;
  }

  /**
   * Observer-side twin of `writtenParentLinkMoved`, for a published batch:
   * did it change the node's RAW parent link? `keys` are the node's changed
   * keys as Yjs reported them to the observer.
   */
  private parentLinkChanged(
    id: string,
    yNode: Y.Map<unknown>,
    keys: Iterable<string | null> | undefined,
  ): boolean {
    if (!keys) return false;
    let written = false;
    for (const key of keys) {
      if (key !== null && affectsHierarchy(key)) {
        written = true;
        break;
      }
    }
    if (!written) return false;
    if (this.hasProjectedParentLinks || !this.shadowProjectionComplete)
      return true;
    const previous = this.shadow.get(id);
    return !previous || readHierarchyParent(yNode) !== previous.parentId;
  }

  /** Valid bulk writes maintain sibling groups incrementally. Projection can
   * change another node's group, so unsafe structural batches re-seed instead. */
  private prepareHierarchyWrite(
    transaction: SceneTransaction,
    node: BaseNode,
    parentId: string | null,
  ): void {
    if (this.hasProjectedParentLinks || transaction.requiresProjection) {
      transaction.requireProjection();
      return;
    }
    // A new id cannot form a cycle in an already valid forest.
    if (!this.yNodes.has(node.id)) {
      if (parentId !== null && !this.yNodes.has(parentId)) {
        transaction.requireProjection();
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
      const parentId = readHierarchyParent(yNode);
      chain.set(id, { parentId });
      id = typeof parentId === 'string' ? parentId : null;
    }
    const parents = projectParentLinks(chain);
    for (const [id, candidate] of chain) {
      if (candidate.parentId !== parents.get(id)) {
        transaction.requireProjection();
        break;
      }
    }
  }

  private invalidateProjectedSiblings(transaction: SceneTransaction): void {
    if (this.hasProjectedParentLinks || transaction.requiresProjection) {
      this.batchSiblings.clear();
    }
  }

  getVersion(): number {
    return this.versionCounter;
  }

  /** False while a transaction is open (see `readState`), and after a failed
   * observer, which may have changed the shadow without counting a version. */
  readsMatchVersion(): boolean {
    return (
      this.shadowProjectionComplete &&
      (this.isNotifying || activeTransaction(this.ydoc) === null)
    );
  }

  getNonPositionVersion(): number {
    return this.nonPositionCounter;
  }

  getStructuralVersion(): number {
    return this.structuralCounter;
  }

  /** Start independent delivery at current content; caller seeds once and owns disposal. */
  createChangeReader(previousFor?: ReadonlySet<keyof NodeComponents>) {
    const reader = this.recentChanges.createReader(previousFor);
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
        },
      ]),
    );
  }

  /** Precision can be revoked by a failed observer before the version advances. */
  hasCompleteShadowProjection(): boolean {
    return this.shadowProjectionComplete;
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
    this.addNodeWithBody(node, parentId, index, options);
  }

  private addNodeWithBody(
    node: BaseNode,
    parentId?: string | null,
    index?: number,
    options?: AddNodeOptions,
    body?: TextBodyCarrier,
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
      // Fail closed up-front (before any Yjs write): a corrupt authoring node
      // is rejected without leaving partial state, mirroring constraints.
      decodeCanonicalRadialShape(
        node.components.radialShape.pointCount,
        node.components.radialShape.innerRatio,
      );
    }
    this.batchSiblings.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        const writes = this.recordWrites();
        this.prepareHierarchyWrite(writes, node, parentId ?? null);
        const sysIndex = this.batchSiblings.computeIndexAt(
          parentId ?? null,
          index,
        );
        const yNode = buildNodeYMap(node, parentId ?? null, sysIndex, options);
        this.yNodes.set(node.id, yNode); // attach before nested-Y-type writes
        populateNestedYTypes(yNode, node, body);
        writes.recordCreated(node.id, {
          parentId: parentId ?? null,
          index: sysIndex,
        });
        this.batchSiblings.record(parentId ?? null, node.id, sysIndex);
        this.invalidateProjectedSiblings(writes);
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
      const writes = this.recordWrites();
      const state = this.readState();
      let victims: string[];
      if (
        state !== LIVE_READ &&
        state !== null &&
        this.pendingHierarchy(state) &&
        this.mergesPendingChildren(state)
      ) {
        // The transaction's own child lists: a second removal in one write
        // (placeholders after a reveal) projected the whole page before.
        victims = [];
        const pending = this.transactionChildEntries(state, id).map(
          (entry) => entry.id,
        );
        while (pending.length) {
          const nodeId = pending.pop()!;
          victims.push(nodeId);
          for (const entry of this.transactionChildEntries(state, nodeId))
            pending.push(entry.id);
        }
      } else if (
        state === LIVE_READ ||
        (state !== null && this.pendingHierarchy(state))
      ) {
        const children = new Map<string, string[]>();
        for (const [nodeId, parentId] of this.liveParents()) {
          if (parentId === null) continue;
          const siblings = children.get(parentId) ?? [];
          siblings.push(nodeId);
          children.set(parentId, siblings);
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
          (readHierarchyParent(yNode) as string | null) ?? null,
          vid,
        );
        this.yNodes.delete(vid);
        writes.recordRemoved(vid);
      }
      this.invalidateProjectedSiblings(writes);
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
   * moved away (e.g. `unwrapContainer`), especially when running inside an
   * outer Yjs transaction where the `byParent` shadow index hasn't been
   * rebuilt yet and `collectDescendants` would return stale results.
   */
  removeNodeOnly(id: string): void {
    this.assertNotNotifying('removeNodeOnly');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      const writes = this.recordWrites();
      writes.requireProjection();
      this.batchSiblings.drop(
        (readHierarchyParent(yNode) as string | null) ?? null,
        id,
      );
      this.yNodes.delete(id);
      writes.recordRemoved(id);
      this.invalidateProjectedSiblings(writes);
    });
  }

  transferSubtreeFrom(
    source: SceneGraphLike,
    id: string,
    parentId: string | null,
    index?: number,
  ): void {
    if (source === this) {
      this.moveNode(id, parentId, index);
      return;
    }
    if (!(source instanceof SceneGraph))
      throw new Error('Cannot transfer between different scene backends');
    this.assertNotNotifying('transferSubtreeFrom');
    source.assertNotNotifying('transferSubtreeFrom');
    const subtree = prepareYjsSubtreeTransfer(
      this,
      source,
      source.yNodes,
      id,
      parentId,
    );
    try {
      this.batchUpdate(() => {
        for (const [at, { node, body }] of subtree.entries()) {
          this.addNodeWithBody(
            node,
            node.parentId,
            at === 0 ? index : undefined,
            undefined,
            body,
          );
        }
      });
    } catch (error) {
      this.removeNode(id);
      throw error;
    }
    source.removeNode(id);
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    this.assertNotNotifying('moveNode');
    this.batchSiblings.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        const yNode = this.yNodes.get(id);
        if (!yNode) return;
        const writes = this.recordWrites();
        const node = this.getNodeLive(id);
        if (node) this.prepareHierarchyWrite(writes, node, newParentId);
        const oldParentId =
          (readHierarchyParent(yNode) as string | null) ?? null;
        const sysIndex = this.batchSiblings.computeIndexAt(newParentId, index);
        // One placement value (+ the legacy pair); see hierarchyPlacement.
        writeHierarchyPlacement(yNode, newParentId, sysIndex);
        writes.recordPlacement(id, { parentId: newParentId, index: sysIndex });
        // Batch sibling cache: the node leaves its old slot and lands at the
        // new index; AFTER computeIndexAt, so a same-parent reposition sees
        // the same sibling set the live-scan path saw (self included).
        this.batchSiblings.drop(oldParentId, id);
        this.batchSiblings.drop(newParentId, id);
        this.batchSiblings.record(newParentId, id, sysIndex);
        this.invalidateProjectedSiblings(writes);
      });
    });
  }

  reorderChildren(parentId: string, newOrder: readonly string[]): void {
    this.assertNotNotifying('reorderChildren');
    let writes = 0;
    transact(this.ydoc, this.origin, () => {
      // The reorder rewrites the parent's whole sys:index chain: drop the
      // batch sibling cache entry so a later nested computeIndexAt re-seeds
      // from the live (rewritten) state instead of the stale snapshot.
      this.batchSiblings.invalidateForReorder(parentId);
      const overlay = this.recordWrites();
      let prev: string | null = null;
      for (const id of newOrder) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        if (this.getNode(id)?.parentId !== parentId) continue;
        const next = indexAfter(prev);
        // A reorder is a placement write too: restating the (unchanged)
        // parent with the new index keeps parent and index one value, so a
        // reorder racing a move resolves to one writer's whole placement.
        writeHierarchyPlacement(yNode, parentId, next);
        overlay.recordPlacement(id, { parentId, index: next });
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
      const writes = this.recordWrites();
      if (partial.name !== undefined) {
        yNode.set(SYS_NAME, partial.name);
        writes.recordMetadata(id);
      }
      if (partial.type !== undefined) {
        yNode.set(SYS_TYPE, partial.type);
        writes.recordIdentity(id);
      }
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
      if (writesComponent(key, partial))
        this.recordWrites().recordComponent(id, key);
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
      this.recordWrites().recordComponent(id, key);
    });
  }

  /** Delete one explicit instance-property override without replacing the
   * nested CRDT map, so concurrent writes to other definition ids compose. */
  removeComponentPropertyValue(id: string, defId: string): void {
    this.assertNotNotifying('removeComponentPropertyValue');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      const values = yNode?.get(COMPONENT_PROPERTIES) as
        Y.Map<string | boolean> | undefined;
      if (!values?.has(defId)) return;
      values.delete(defId);
      this.recordWrites().recordComponent(id, 'componentProperties');
    });
  }

  /** Patch the item `itemId` (see `SceneGraphLike.updateCollectionItem`). */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    partial: Partial<CollectionItem<K>>,
  ): void {
    this.assertNotNotifying('updateCollectionItem');
    transact(this.ydoc, this.origin, () => {
      if (
        updateCollectionItemIn(this.yNodes, nodeId, collection, itemId, partial)
      )
        this.recordWrites().recordCollectionItem(nodeId, collection, itemId);
    });
  }

  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void {
    this.assertNotNotifying('replaceCollectionItems');
    transact(this.ydoc, this.origin, () => {
      if (replaceCollectionItemsIn(this.yNodes, nodeId, collection, items))
        this.recordWrites().recordCollectionItem(nodeId, collection, undefined);
    });
  }

  /** Delete one optional field of the item `itemId`. */
  clearCollectionItemField<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    field: keyof CollectionItem<K> & string,
  ): void {
    this.assertNotNotifying('clearCollectionItemField');
    transact(this.ydoc, this.origin, () => {
      if (
        clearCollectionItemFieldIn(
          this.yNodes,
          nodeId,
          collection,
          itemId,
          field,
        )
      )
        this.recordWrites().recordCollectionItem(nodeId, collection, itemId);
    });
  }

  /** Resolve a view position to an item id, stamping a legacy row
   *  (see `SceneGraphLike.ensureCollectionItemId`). */
  ensureCollectionItemId<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    preferredId?: string,
  ): string | undefined {
    const current = collectionItemIdAt(this.yNodes, nodeId, collection, index);
    if (current !== null) return current;
    this.assertNotNotifying('ensureCollectionItemId');
    let id: string | undefined;
    transact(this.ydoc, this.origin, () => {
      id = ensureCollectionItemIdIn(
        this.yNodes,
        nodeId,
        collection,
        index,
        preferredId,
      );
      if (id !== undefined)
        this.recordWrites().recordCollectionItem(nodeId, collection, id);
    });
    return id;
  }

  /** Live (same-transaction) read of the item `itemId`. */
  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): CollectionItem<K> | undefined {
    return readCollectionItem(this.yNodes, nodeId, collection, itemId);
  }

  /** Insert an item; returns the id it was stored under. */
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): string | undefined {
    this.assertNotNotifying('insertCollectionItem');
    let id: string | undefined;
    transact(this.ydoc, this.origin, () => {
      id = insertCollectionItemIn(this.yNodes, nodeId, collection, item, index);
      if (id !== undefined)
        this.recordWrites().recordCollectionItem(nodeId, collection, id);
    });
    return id;
  }

  /** Remove the item `itemId`. */
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): void {
    this.assertNotNotifying('removeCollectionItem');
    transact(this.ydoc, this.origin, () => {
      if (removeCollectionItemIn(this.yNodes, nodeId, collection, itemId))
        this.recordWrites().recordCollectionItem(nodeId, collection, itemId);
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

  // --- External writers ---

  /**
   * Declare a write to `component` of node `nodeId` that was made inside the
   * open transaction WITHOUT going through this graph's write API, so reads
   * later in the same transaction decode that component again. A text body
   * edited in place needs no note (the read mirror holds the body by
   * reference). No-op outside a transaction.
   */
  noteComponentWrite(nodeId: string, component: keyof NodeComponents): void {
    this.openTransaction()?.recordComponent(nodeId, component);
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

  /** Drain what each body document published in this batch did, so its
   * change fact describes the edit (and nothing is reported twice). */
  private takeTextBodyEffects(
    events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  ): ReadonlyMap<string, TextBodyEventEffect | null> {
    const effects = new Map<string, TextBodyEventEffect | null>();
    for (const event of events) {
      if (event.target === this.yNodes) {
        // A node added (or replaced) in this batch reports no body edit: what
        // its body did while it was being built is part of the addition, and
        // must not surface as an edit in the next batch.
        for (const [nodeId, change] of event.changes.keys) {
          if (change.action === 'delete') continue;
          const carrier = this.yNodes.get(nodeId)?.get(TEXT_BODY);
          if (isTextBodyCarrier(carrier))
            textBodyStoreFor(this.ydoc).takeEffect(carrier);
        }
        continue;
      }
      if (
        event.path.length === 1 &&
        event instanceof Y.YMapEvent &&
        event.keysChanged.has(TEXT_BODY)
      )
        textBodyStoreFor(this.ydoc).followCarrier(
          event.target as Y.Map<unknown>,
        );
      if (event.path.length < 2 || event.path[1] !== TEXT_BODY) continue;
      const nodeId = String(event.path[0]);
      if (effects.has(nodeId)) continue;
      const carrier = event.target;
      effects.set(
        nodeId,
        isTextBodyCarrier(carrier)
          ? textBodyStoreFor(this.ydoc).takeEffect(carrier)
          : null,
      );
    }
    return effects;
  }

  private handleObserver(
    events: Y.YEvent<Y.AbstractType<unknown>>[],
    transaction: Y.Transaction,
  ): void {
    // A hook or subscriber in the current batch may have called `destroy()`;
    // Yjs can still deliver queued nested events for the same batch. Bail out
    // so we don't operate on cleared shadow/listener state.
    if (this.destroyed) return;
    this.batchSiblings.clear();
    // The transaction publishes into the shadow now; its overlay is spent.
    if (this.pending?.token === transaction) {
      this.pending.dispose();
      this.pending = null;
    }
    const bodyEffects = this.takeTextBodyEffects(events);
    const causal = this.subscriptions.hasCausalListeners()
      ? {
          source: this.classifySource({
            local: transaction.local,
            origin: transaction.origin,
          }),
          facts: copyChangeFacts(
            events,
            this.yNodes,
            (nodeId) => bodyEffects.get(nodeId) ?? null,
          ),
        }
      : undefined;
    const batch = measureDevWork(
      'scene.scan-events',
      () => scanEvents(events, this.yNodes, this.shadow),
      () => ({ events: events.length }),
    );
    if (batch.empty) return;
    devTrace('scene-graph.observer-batch.begin', () => ({
      graphId: this.debugId,
      nodeOps: [...batch.nodeChanges].map(([id, c]) => [id, c.op]),
      touched: [...batch.nodeChanges].flatMap(([id, change]) =>
        change.touched === undefined ? [] : [[id, [...change.touched]]],
      ),
      parentChanges: [...batch.parentChanges],
      yNodeCount: this.yNodes.size,
      versionBefore: this.versionCounter,
      structuralVersionBefore: this.structuralCounter,
    }));

    this.isNotifying = true;
    try {
      const canReuseShadow = isSoleUnpublishedTransaction(
        this.ydoc,
        transaction,
      );
      const hierarchyChanged =
        !canReuseShadow ||
        events.some(
          (event) =>
            event.target === this.yNodes ||
            (event.path.length === 1 &&
              event instanceof Y.YMapEvent &&
              this.parentLinkChanged(
                String(event.path[0]),
                event.target as Y.Map<unknown>,
                event.keysChanged,
              )),
        );
      // A batch whose every hierarchy change lands on a valid link keeps the
      // forest canonical: only the moved nodes change parent, and only they
      // are re-indexed. Anything else projects the whole forest.
      const localMoves =
        hierarchyChanged && canReuseShadow ? this.canonicalMoves(batch) : null;
      const previousParents =
        hierarchyChanged &&
        localMoves === null &&
        (!canReuseShadow || !this.canApplyToCanonicalForest(batch))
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
          }
        },
        () => ({
          graphId: this.debugId,
          nodes: batch.nodeChanges.size,
          touched: batch.touchedCount,
          parents: batch.parentsAffected.size,
        }),
      );
      if (previousParents)
        this.applyHierarchyProjection(batch, previousParents);
      else if (localMoves) this.applyCanonicalMoves(batch, localMoves);
      // Teardown during canonical decoding remains terminal.
      if (this.destroyed) return;
      measureDevWork(
        'scene.invalidate',
        () => this.invalidateCaches(batch, shadowSummary),
        () => ({
          graphId: this.debugId,
          nodes: batch.nodeChanges.size,
          touched: batch.touchedCount,
          parents: batch.parentsAffected.size,
        }),
      );
      measureDevWork(
        'scene.hooks',
        () => this.fireHooks(batch, shadowSummary.hasStructural),
        () => ({
          graphId: this.debugId,
          nodes: batch.nodeChanges.size,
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
        () => ({ nodes: batch.nodeChanges.size }),
      );
      devTrace('scene-graph.observer-batch.applied', () => ({
        graphId: this.debugId,
        nodeOps: [...batch.nodeChanges].map(([id, c]) => [id, c.op]),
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

  private canApplyToCanonicalForest(batch: ObserverBatch): boolean {
    return (
      !this.hasProjectedParentLinks &&
      this.shadowProjectionComplete &&
      preservesCanonicalForest(
        batch.nodeChanges,
        this.shadow,
        (id) => readHierarchyParent(this.yNodes.get(id)),
        (id) => this.nodeIndex.childSetOf(id),
        (id) => this.liveNodeExists(LIVE_READ, id),
      )
    );
  }

  /**
   * The parent each moved node takes, when this batch keeps a complete,
   * canonical forest canonical, or `null` when it may not (the forest is then
   * projected whole). A batch qualifies when it only adds below an existing
   * parent, removes whole subtrees, and moves existing nodes onto a link that is its
   * own effective link: the new parent exists, survives the batch, and is not
   * below the node it receives. Such a move changes no other node's parent,
   * so projecting every node of the scene for it is work proportional to the
   * document for a change proportional to the edit.
   */
  private canonicalMoves(
    batch: ObserverBatch,
  ): ReadonlyMap<string, string | null> | null {
    if (this.hasProjectedParentLinks || !this.shadowProjectionComplete)
      return null;
    const moves = new Map<string, string | null>();
    const rawParent = (id: string): unknown =>
      readHierarchyParent(this.yNodes.get(id));
    for (const [id, { op }] of batch.nodeChanges) {
      if (op === 'recreated') return null;
      if (op === 'removed') {
        if (
          !removalOrphansNone(batch.nodeChanges, this.nodeIndex.childSetOf(id))
        )
          return null;
        continue;
      }
      const parentId = rawParent(id);
      if (op === 'touched') {
        const previous = this.shadow.get(id);
        if (!previous) return null;
        if (parentId === previous.parentId) continue;
      }
      if (parentId !== null) {
        if (
          typeof parentId !== 'string' ||
          parentId === id ||
          !this.shadow.has(parentId) ||
          batch.nodeChanges.get(parentId)?.op === 'removed'
        )
          return null;
      }
      if (op !== 'touched') continue;
      moves.set(id, parentId as string | null);
    }
    // Every changed link is in `moves`; every unchanged survivor still has
    // its committed parent. Check the final forest once per visited ancestor.
    const visited = new Map<string, string>();
    for (const start of moves.keys()) {
      let id: string | null = start;
      while (id !== null && !visited.has(id)) {
        visited.set(id, start);
        const movedParent = moves.get(id);
        id =
          movedParent === undefined
            ? this.shadow.get(id)!.parentId
            : movedParent;
      }
      if (id !== null && visited.get(id) === start) return null;
    }
    return moves;
  }

  /** Re-index exactly the nodes a canonical batch moved (see `canonicalMoves`). */
  private applyCanonicalMoves(
    batch: ObserverBatch,
    moves: ReadonlyMap<string, string | null>,
  ): void {
    for (const [id, parentId] of moves) {
      const node = this.shadow.get(id);
      if (!node) continue;
      const previousParentId = node.parentId ?? null;
      if (previousParentId === parentId) continue;
      this.nodeIndex.indexMove(id, previousParentId, parentId);
      this.shadow.set(id, { ...node, parentId });
      batch.parentChanges.add(id);
      batch.parentsAffected.add(previousParentId);
      batch.parentsAffected.add(parentId);
      batch.reparented.set(id, { previousParentId, parentId });
      this.recentChanges.recordFullChange(id, node);
    }
  }

  /** Phase 1: rebuild shadow cache + byParent index per NodeOp. */
  private applyShadowChanges(
    batch: ObserverBatch,
    canReuseShadow: boolean,
  ): ShadowChangeSummary {
    let xyMetadata = canReuseShadow && batch.nodeChanges.size > 0;
    let hasStructural = false;
    for (const [id, change] of batch.nodeChanges) {
      const { op, touched: prefixes, positionOnly: precision } = change;
      // Same metadata predicate formerly evaluated by invalidateCaches.
      // Classify even missing/malformed nodes; successful publication decides
      // completeness only after the entire apply pass finishes.

      if (
        op !== 'touched' ||
        prefixes?.size !== 1 ||
        !prefixes.has('transform') ||
        precision !== true
      )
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
          this.recentChanges.recordChanged(id, true, prev);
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
            this.recentChanges.recordChanged(id, true, prev);
            break;
          }
          const node = rebuildShadow(yNode);
          if (this.destroyed) return { xyMetadata: false, hasStructural };
          if (!node) {
            this.shadowProjectionComplete = false;
            this.recentChanges.recordChanged(id, true, prev);
            break;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id, true, prev);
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
          const fullUpdate = batch.fullUpdateNodes.has(id);
          const positionOnly =
            canReuseShadow &&
            this.shadowProjectionComplete &&
            prev !== undefined &&
            !fullUpdate &&
            prefixes?.size === 1 &&
            prefixes.has('transform') &&
            precision === true;
          const next = !canReuseShadow
            ? rebuildShadow(yNode)
            : positionOnly
              ? rebuildPositionShadow(yNode, prev)
              : rebuildShadow(yNode, prev, prefixes);
          if (this.destroyed) return { xyMetadata: false, hasStructural };
          if (!next) {
            this.shadowProjectionComplete = false;
            continue;
          }
          // Parent intent is projected after the complete batch, including
          // queued writes and indirect cycle/orphan consequences. Retain the
          // indexed effective link until that single publication boundary.
          const siblingOrderOnly =
            change.placementOnly === true &&
            canReuseShadow &&
            this.shadowProjectionComplete &&
            prev !== undefined &&
            prev.parentId === next.parentId;
          if (prev) next.parentId = prev.parentId;
          this.shadow.set(id, next);
          this.recentChanges.recordTouchedChange(
            id,
            prefixes,
            !canReuseShadow && precision === true ? false : precision,
            fullUpdate,
            canReuseShadow ? prev : undefined,
            siblingOrderOnly,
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
    batch: ObserverBatch,
    previousParents: ReadonlyMap<string, string | null>,
  ): void {
    const parents = projectParentLinks(this.shadow, (id) =>
      readHierarchyParent(this.yNodes.get(id)),
    );
    this.hasProjectedParentLinks = false;
    batch.reparented.clear();
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (readHierarchyParent(this.yNodes.get(id)) !== parentId)
        this.hasProjectedParentLinks = true;
      if (node.parentId !== parentId) {
        this.nodeIndex.indexMove(id, node.parentId, parentId);
        this.shadow.set(id, { ...node, parentId });
      }
      const previousParentId = previousParents.get(id);
      const op = batch.nodeChanges.get(id)?.op;
      if (op === 'added' || op === 'recreated')
        batch.parentsAffected.add(parentId);
      if (previousParentId === undefined || previousParentId === parentId)
        continue;
      batch.parentChanges.add(id);
      batch.parentsAffected.add(previousParentId);
      batch.parentsAffected.add(parentId);
      batch.reparented.set(id, { previousParentId, parentId });
      this.recentChanges.recordFullChange(id, node);
    }
  }

  /** Phase 1b: bump counters, drop stale caches. parentsAffected is computed
   *  up front in `scanEvents` (phase purity: scan computes, apply applies). */
  private invalidateCaches(
    batch: ObserverBatch,
    summary: ShadowChangeSummary,
  ): void {
    this.versionCounter++;
    const xyOnly =
      this.shadowProjectionComplete &&
      batch.fullUpdateNodes.size === 0 &&
      summary.xyMetadata;
    if (!xyOnly) this.nonPositionCounter++;
    if (summary.hasStructural || batch.parentChanges.size)
      this.structuralCounter++;

    // Invalidate cached views before fan-out.
    this.nodeIndex.invalidateBatch(batch);
  }

  /** Phase 2: fire lifecycle hooks. */
  private fireHooks(batch: ObserverBatch, hasStructural: boolean): void {
    const hooks = this.hooks;
    if (!hooks) return;
    const publish = () => this.fireNodeHooks(batch, hooks, hasStructural);
    if (hooks.withBatch) {
      safeCall('[SceneGraph] hook batch publication failed', () =>
        hooks.withBatch?.(publish),
      );
    } else {
      publish();
    }
  }

  private fireNodeHooks(
    batch: ObserverBatch,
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
      for (const [id, { op }] of batch.nodeChanges) {
        if (op === 'removed' || op === 'recreated') {
          const prev = this.removedShadows.get(id);
          if (prev) {
            safeCall(`[SceneGraph] onNodeRemoved hook failed for ${id}`, () =>
              hooks.onNodeRemoved?.(id, prev),
            );
          }
        }
      }
      for (const [id, { op }] of batch.nodeChanges) {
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
    for (const [id, change] of batch.nodeChanges) {
      if (change.touched === undefined) continue;
      const prefixes = change.touched;
      // Recreated/added nodes get a full rebuild via onNodeAdded above; skip
      // component callbacks for them (the fresh node is fully new to subscribers).
      const op = change.op;
      if (op === 'recreated' || op === 'added') continue;
      if (op === 'touched' && batch.fullUpdateNodes.has(id)) {
        try {
          hooks.onNodeMetadataChanged?.(id);
        } catch (err) {
          console.error(
            `[SceneGraph] onNodeMetadataChanged hook failed for ${id}`,
            err,
          );
        }
      }
      for (const p of prefixes) {
        // Successful publication needs no diagnostic string or per-node closure.
        try {
          if (p === 'transform' && change.positionOnly === true) {
            hooks.onComponentChanged?.(id, p, POSITION_ONLY_HOOK_FACTS);
          } else {
            hooks.onComponentChanged?.(id, p);
          }
        } catch (err) {
          console.error(
            `[SceneGraph] onComponentChanged hook failed for ${id}.${p}`,
            err,
          );
        }
      }
    }
    for (const [id, { previousParentId, parentId }] of batch.reparented) {
      const op = batch.nodeChanges.get(id)?.op;
      if (op === 'recreated' || op === 'added') continue;
      safeCall(`[SceneGraph] onNodeReparented hook failed for ${id}`, () =>
        hooks.onNodeReparented?.(id, previousParentId, parentId),
      );
    }
  }
}

/** Read-state marker: decode the store directly (see the Reads header). */
const LIVE_READ = Symbol('live-read');

/** Does `writeComponentPartial(key, partial)` write anything? A partial with
 * no field writes nothing, except for the two components it rewrites whole. */
function writesComponent(key: keyof NodeComponents, partial: object): boolean {
  if (key === 'layoutChild' || key === 'path') return true;
  for (const _field in partial) return true;
  return false;
}

const nativeSceneReadMethods = {
  getNode: SceneGraph.prototype.getNode,
  getAllNodes: SceneGraph.prototype.getAllNodes,
  getVersion: SceneGraph.prototype.getVersion,
  getNonPositionVersion: SceneGraph.prototype.getNonPositionVersion,
  hasCompleteShadowProjection: SceneGraph.prototype.hasCompleteShadowProjection,
  getDescendants: SceneGraph.prototype.getDescendants,
  getChildIds: SceneGraph.prototype.getChildIds,
  getParent: SceneGraph.prototype.getParent,
  getAncestors: SceneGraph.prototype.getAncestors,
};

function isNativeSceneReader(graph: object): graph is SceneGraph {
  // WeakSet.has does not execute Proxy traps. Inspect descriptors only after
  // exact native construction has been established, without invoking getters.
  if (!nativeSceneReaders.has(graph)) return false;
  for (const name of Object.keys(nativeSceneReadMethods)) {
    if (Object.getOwnPropertyDescriptor(graph, name) !== undefined)
      return false;
    if (
      Object.getOwnPropertyDescriptor(SceneGraph.prototype, name)?.value !==
      Reflect.get(nativeSceneReadMethods, name)
    )
      return false;
  }
  return true;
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

function hasUnchangedNativeMethods(
  graph: object,
  methods: Readonly<Record<string, unknown>>,
): boolean {
  for (const [name, method] of Object.entries(methods)) {
    if (
      Object.getOwnPropertyDescriptor(graph, name) !== undefined ||
      Object.getOwnPropertyDescriptor(SceneGraph.prototype, name)?.value !==
        method
    )
      return false;
  }
  return true;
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
