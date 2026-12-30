/**
 * `CompactSceneGraph`, the scene graph of ONE page over a
 * {@link CompactDocument}: the same public surface as the Yjs-backed
 * `SceneGraph` (reads, writes, subscriptions, change facts, the recent-change
 * journal, lifecycle hooks, read-your-own-writes inside a batch, the rooted
 * hierarchy projection), with the compact store as its canonical state.
 *
 * Reads answer a POJO shadow with structural sharing, rebuilt from the
 * effective (committed + pending) properties through the engine's own node
 * decoder (`rebuildShadow`, fed a Y.Map-shaped view). Writes run the engine's
 * own node writers (`nodeWrites.ts`, `collectionItems.ts`) against a recording
 * view and store the result as document ops; the outermost transaction is one
 * batch for the outbox.
 *
 * Publication: every {@link DocumentChange} the document publishes (a local
 * transaction, an acknowledgement, a rejection, another client's batch) runs
 * the same five phases the Yjs graph runs on an observer batch: classify node
 * changes, rebuild shadows, project the hierarchy, fire lifecycle hooks, fan
 * out to subscribers (with causal facts in the engine's vocabulary).
 *
 * A node is a member of this page while it is LIVE (`CompactDocument`) and its
 * placement chain reaches this page. Moving a root to another page is one
 * placement write: the subtree leaves this graph and enters the other.
 */
import { visitSceneHierarchy } from '../scene/visitSceneHierarchy';
import type { PageComponentSources } from '../scene/ComponentIndexReader';
import * as Y from 'yjs';
import {
  SYS_PLACEMENT as COMPACT_PLACEMENT,
  SYS_TOMBSTONE,
  type JsonValue,
  type Placement,
} from '@repo/document-ops';
import type {
  BaseNode,
  NodeComponents,
  OptionalComponentKey,
} from '../nodes/types';
import type {
  AddNodeOptions,
  CollectionItem,
  CollectionKey,
  SceneGraphCausalSubscription,
  SceneGraphLike,
  UpdateComponentOptions,
} from '../scene/SceneGraphLike';
import type {
  AllListener,
  CausalAllListener,
  ChildrenListener,
  NodeListener,
  StructureListener,
} from '../scene/SceneGraph';
import type {
  SceneChangeFact,
  SceneChangeSource,
  SceneChangeSourceClassifier,
  SceneCollectionKey,
} from '../scene/changeFacts';
import type { NodeLifecycleHooks } from '../scene/NodeLifecycleHooks';
import type { ObserverBatch, NodeOp } from '../scene/observerBatch';
import { NodeIndex, type ChildIndexEntry } from '../scene/NodeIndex';
import { compareChildEntries, insertChildEntry } from '../scene/childOrder';
import { SceneShadow } from '../scene/SceneShadow';
import { RecentChanges, type RecentNodeChange } from '../scene/RecentChanges';
import { SubscriptionHub } from '../scene/SubscriptionHub';
import {
  rebuildNodePlacement,
  rebuildPositionShadow,
  rebuildShadow,
} from '../scene/shadow';
import { placementOfNode, type NodePlacement } from '../scene/nodePlacement';
import {
  applyCanonicalMoves,
  canonicalMoves,
  projectParentLinks,
} from '../scene/hierarchyProjection';
import {
  buildNodeYMap,
  clearComponent,
  populateNestedYTypes,
  writeComponentPartial,
} from '../scene/nodeWrites';
import {
  clearCollectionItemField as clearCollectionItemFieldIn,
  insertCollectionItem as insertCollectionItemIn,
  removeCollectionItem as removeCollectionItemIn,
  replaceCollectionItems as replaceCollectionItemsIn,
  updateCollectionItem as updateCollectionItemIn,
} from '../scene/collectionItems';
import { textBodyAccess } from '../scene/textBodyAccess';
import {
  editDetachedTextBody,
  type TextBodyHandle,
} from '../nodes/text/textBody';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import {
  COMPONENT_PROPERTIES,
  EFFECTS,
  FILLS,
  INSTANCE_COMPONENT_SET_ID,
  STROKES,
  SYS_INDEX,
  SYS_NAME,
  SYS_PLACEMENT,
  SYS_TYPE,
  TEXT_BODY,
  TRANSFORM_X,
  TRANSFORM_Y,
  componentPrefixOf,
} from '../scene/keys';
import { indexAfter, indexBetween } from '../crdt/FractionalIndex';
import { decodeCanonicalConstraints } from '../scene/constraintsSchema';
import { decodeCanonicalRadialShape } from '../scene/radialShapeSchema';
import { decodeStrokeWeight } from '../scene/strokeWeightSchema';
import { readInstanceRootNameOverride } from '../scene/instanceOverrideRecords';
import {
  replaceTextBodyContent,
  TEXT_BODY_FRAGMENT,
} from '../scene/textBodyStore';
import { safeCall } from '../crdt/observerDispatch';
import { assertNever } from '../utils/assert';
import { IS_DEV } from '../utils/env';
import { jsonEqual } from '../utils/equality';
import {
  CompactDocument,
  TEXT_JOURNAL_KEY,
  type DocumentChange,
  type EntityChange,
} from './CompactDocument';
import {
  CompactNodeReadView,
  CompactNodeWriteView,
  CompactScratch,
  enginePlacement,
  type NodeStorage,
} from './nodeViews';
import {
  COMPACT_NESTED_MAPS,
  compactPropsOfYNode,
  entryKey,
  itemKey,
  nestedMemberOf,
  presentKey,
} from './nodeCodec';

const REMOTE_SOURCE: SceneChangeSource = { kind: 'remote' };
const OWN_AUTHORED_SOURCE: SceneChangeSource = { kind: 'local-authored' };
const LOCAL_DERIVED_SOURCE: SceneChangeSource = { kind: 'local-derived' };

const COLLECTION_KEYS: Readonly<Record<CollectionKey, string>> = {
  fills: FILLS,
  strokes: STROKES,
  effects: EFFECTS,
};
const COLLECTION_FACT: ReadonlyMap<string, SceneCollectionKey> = new Map([
  [FILLS, 'fills'],
  [STROKES, 'strokes'],
  [EFFECTS, 'effects'],
]);

interface ShadowChangeSummary {
  readonly xyMetadata: boolean;
  readonly hasStructural: boolean;
}

interface MutableObserverNodeChange {
  op: NodeOp;
  placementOnly?: boolean;
  touched: Set<keyof NodeComponents> | undefined;
  positionOnly: boolean | undefined;
}

/** Per open document transaction: what this graph has replayed of its journal. */
interface TxnReads {
  readonly journal: readonly unknown[];
  cursor: number;
  readonly decoded: Map<
    string,
    { readonly version: number; readonly node: BaseNode | null }
  >;
  readonly touched: Set<string>;
  /** Nodes whose create / tombstone / placement the transaction wrote. */
  readonly hierarchyTouched: Set<string>;
  /** Hierarchy-touched members by their raw parent. */
  readonly touchedByParent: Map<string | null, Set<string>>;
  readonly touchedParent: Map<string, string | null>;
  /** The written hierarchy may not be the committed forest's (orphans,
   * cycles, projected links): reads project the whole page. */
  needsProjection: boolean;
  projection: Map<string, string | null> | null;
  readonly childLists: Map<string | null, ChildIndexEntry[]>;
  version: number;
}

export interface CompactSceneGraphOptions {
  /** The origin this graph's own writes are made with (tracked by history). */
  readonly origin?: unknown;
}

/** Live (same-transaction) placement of a node, as the engine reads it. */
function rawEngineParent(doc: CompactDocument, id: string): string | null {
  return enginePlacement(doc, id)?.parentId ?? null;
}

export class CompactSceneGraph
  implements SceneGraphCausalSubscription, SceneGraphLike
{
  readonly pageId: string;
  readonly origin: unknown;
  private readonly store: CompactDocument;

  private readonly shadow = new SceneShadow();
  private readonly removedShadows = new Map<string, BaseNode>();
  private shadowProjectionComplete = true;
  private readonly nodeIndex: NodeIndex;
  private readonly recentChanges = new RecentChanges();
  private readonly subscriptions = new SubscriptionHub();
  private readonly readView: CompactNodeReadView;
  private readonly txnView: CompactNodeReadView;
  private readonly scratch: CompactScratch;

  private versionCounter = 0;
  private nonPositionCounter = 0;
  private structuralCounter = 0;
  private isNotifying = false;
  private destroyed = false;
  private hasProjectedParentLinks = false;
  private hooks?: NodeLifecycleHooks;
  private txnReads: TxnReads | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    store: CompactDocument,
    pageId: string,
    options: CompactSceneGraphOptions = {},
  ) {
    this.store = store;
    this.pageId = pageId;
    this.origin = options.origin ?? this;
    this.readView = new CompactNodeReadView(store);
    this.txnView = new CompactNodeReadView(store);
    this.scratch = new CompactScratch(store.clientID);
    // NodeIndex reads a child's fractional index through `readHierarchyIndex`
    // on a node map; one reusable placement-only shim answers it.
    let shimId = '';
    const shim = {
      has: () => false,
      get: (key: string) =>
        key === SYS_PLACEMENT ? enginePlacement(store, shimId) : undefined,
    };
    const nodes = { get: (id: string) => ((shimId = id), shim) };
    this.nodeIndex = new NodeIndex(
      nodes as unknown as Y.Map<Y.Map<unknown>>,
      this.shadow,
    );

    store.loadPage(pageId);
    for (const id of store.pageNodeIds(pageId)) {
      if (!store.isLive('node', id)) continue;
      const node = rebuildShadow(this.readView.reset(id));
      if (!node) {
        this.shadowProjectionComplete = false;
        continue;
      }
      this.shadow.set(id, node);
    }
    this.indexHydratedHierarchy();
    this.unsubscribe = store.subscribe((change) => this.handleChange(change));
  }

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

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe();
    this.subscriptions.clear();
    this.recentChanges.dispose();
    this.shadow.clear();
    this.shadowProjectionComplete = false;
    this.nodeIndex.dispose();
    this.removedShadows.clear();
    this.scratch.destroy();
    this.txnReads = null;
    this.hooks = undefined;
  }

  // --- Classification / hooks ------------------------------------------------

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

  setChangeSourceClassifier(
    classifier: SceneChangeSourceClassifier | null,
  ): void {
    this.classifySource = classifier ?? this.classifyOwnWrites;
  }

  private componentSources: PageComponentSources | null = null;

  /** See `SceneGraph.setComponentSources`. */
  setComponentSources(lookup: PageComponentSources | null): void {
    this.componentSources = lookup;
  }

  getComponentSources(): PageComponentSources | null {
    return this.componentSources;
  }

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  // --- Membership ----------------------------------------------------------

  private isMember(id: string): boolean {
    return (
      this.store.isLive('node', id) && this.store.pageOf(id) === this.pageId
    );
  }

  private hasBody(id: string): boolean {
    return this.store.get('node', id, TEXT_BODY) === true;
  }

  // --- Text bodies ---------------------------------------------------------

  private readonly textBodies = textBodyAccess((id) =>
    this.isMember(id) && this.hasBody(id)
      ? this.store.bodies.fragment(id)
      : undefined,
  );
  readonly readTextBody = this.textBodies.readTextBody;
  readonly getTextBodyRevision = this.textBodies.getTextBodyRevision;
  readonly textBodyFragment = this.textBodies.textBodyFragment;

  readonly editTextBody = (
    nodeId: string,
    edit: (body: TextBodyHandle) => void,
  ): boolean => {
    if (!this.isMember(nodeId) || !this.hasBody(nodeId)) return false;
    this.store.transact(this.origin, () => {
      this.store.bodies.edit(
        nodeId,
        (fragment) =>
          editDetachedTextBody(fragment, edit, () =>
            this.store.noteBodyReplacement(nodeId),
          ),
        this.store.transactionOrigin,
      );
    });
    return true;
  };

  /** Every compact body is a document of its own already. */
  ensureTextBodyDocument(nodeId: string): boolean {
    return this.isMember(nodeId) && this.hasBody(nodeId);
  }

  // --- Reads ---------------------------------------------------------------

  getNode(id: string): BaseNode | undefined {
    const txn = this.readState();
    return txn === null ? this.shadow.get(id) : this.transactionNode(txn, id);
  }

  getNodeLive(id: string): BaseNode | undefined {
    return this.getNode(id);
  }

  getNodePlacement(id: string): NodePlacement | undefined {
    const txn = this.readState();
    if (txn === null) return placementOfNode(this.shadow.get(id));
    if (!this.isMember(id)) return undefined;
    const placement = rebuildNodePlacement(this.txnView.reset(id));
    return placement
      ? { ...placement, parentId: this.effectiveParent(txn, id) }
      : undefined;
  }

  acquireNodeNames() {
    if (
      !this.shadowProjectionComplete ||
      this.isNotifying ||
      this.readState()?.touched.size
    )
      return undefined;
    return this.shadow.acquireNodeNames();
  }

  *getNodeNames(): IterableIterator<string> {
    for (const id of this.store.pageNodeIds(this.pageId)) {
      if (!this.store.isLive('node', id)) continue;
      const view = this.txnView.reset(id);
      const authored = view.has(INSTANCE_COMPONENT_SET_ID)
        ? readInstanceRootNameOverride(view)
        : undefined;
      const name: unknown = authored ?? view.get(SYS_NAME);
      if (typeof name === 'string') yield name;
    }
  }

  getNodeCount(): number | undefined {
    return this.readState() === null ? this.shadow.size : undefined;
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    const txn = this.readState();
    if (txn === null || txn.touched.size === 0)
      return this.nodeIndex.getAllNodes();
    const nodes = new Map<string, BaseNode>();
    for (const id of this.shadow.keys()) {
      const node = this.transactionNode(txn, id);
      if (node) nodes.set(id, node);
    }
    for (const id of txn.touched) {
      if (nodes.has(id)) continue;
      const node = this.transactionNode(txn, id);
      if (node) nodes.set(id, node);
    }
    return nodes;
  }

  getRootIds(): readonly string[] {
    return this.getChildIds(null);
  }

  captureSettledChildOrder():
    ReadonlyMap<string | null, readonly string[]> | undefined {
    return this.readState() === null
      ? this.nodeIndex.captureChildOrder()
      : undefined;
  }

  getChildIds(parentId: string | null): readonly string[] {
    const txn = this.readState();
    if (txn === null) return this.nodeIndex.sortedChildIdsOf(parentId);
    const entries = this.transactionChildEntries(txn, parentId);
    return entries === this.nodeIndex.sortedChildEntriesOf(parentId)
      ? this.nodeIndex.sortedChildIdsOf(parentId)
      : entries.map(({ id }) => id);
  }

  getChildIdsLive(parentId: string | null): readonly string[] {
    return this.getChildIds(parentId);
  }

  getChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[] {
    const txn = this.readState();
    return txn === null
      ? this.nodeIndex.sortedChildEntriesOf(parentId)
      : this.transactionChildEntries(txn, parentId);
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

  getDescendants(id: string): BaseNode[] {
    const out: BaseNode[] = [];
    visitSceneHierarchy(this.getChildIds(id), (childId) => {
      const child = this.getNode(childId);
      if (!child) return;
      out.push(child);
      return this.getChildIds(childId);
    });
    return out;
  }

  getVersion(): number {
    return this.versionCounter;
  }

  readsMatchVersion(): boolean {
    return (
      this.shadowProjectionComplete &&
      (this.isNotifying || !this.store.inTransaction)
    );
  }

  getNonPositionVersion(): number {
    return this.nonPositionCounter;
  }

  getStructuralVersion(): number {
    return this.structuralCounter;
  }

  createChangeReader(previousFor?: ReadonlySet<keyof NodeComponents>) {
    const reader = this.recentChanges.createReader(previousFor);
    return {
      read: () => this.withShadowPrecision(reader.read()),
      dispose: () => reader.dispose(),
    };
  }

  getRecentNodeChanges(): ReadonlyMap<string, RecentNodeChange> {
    return this.withShadowPrecision(this.recentChanges.drainNodeChanges());
  }

  private withShadowPrecision(
    changes: ReadonlyMap<string, RecentNodeChange>,
  ): ReadonlyMap<string, RecentNodeChange> {
    if (this.shadowProjectionComplete) return changes;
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

  hasCompleteShadowProjection(): boolean {
    return this.shadowProjectionComplete;
  }

  // --- Transaction reads ---------------------------------------------------

  /** `null`: read the published shadow. */
  private readState(): TxnReads | null {
    if (this.isNotifying || !this.store.inTransaction) return null;
    const journal = this.store.journal;
    let txn = this.txnReads;
    if (txn === null || txn.journal !== journal) {
      txn = {
        journal,
        cursor: 0,
        decoded: new Map(),
        touched: new Set(),
        hierarchyTouched: new Set(),
        touchedByParent: new Map(),
        touchedParent: new Map(),
        needsProjection:
          this.hasProjectedParentLinks || !this.shadowProjectionComplete,
        projection: null,
        childLists: new Map(),
        version: 0,
      };
      this.txnReads = txn;
    }
    if (txn.cursor < journal.length) this.syncJournal(txn);
    return txn;
  }

  /** Replay the journal written since the last read. */
  private syncJournal(txn: TxnReads): void {
    const journal = this.store.journal;
    const hierarchy = new Set<string>();
    for (; txn.cursor < journal.length; txn.cursor++) {
      const entry = journal[txn.cursor]!;
      if (entry.kind !== 'node') continue;
      txn.touched.add(entry.id);
      txn.decoded.delete(entry.id);
      if (
        entry.key === null ||
        entry.key === COMPACT_PLACEMENT ||
        entry.key === SYS_TOMBSTONE
      )
        hierarchy.add(entry.id);
    }
    if (hierarchy.size === 0) return;
    txn.version++;
    txn.projection = null;
    for (const id of hierarchy) {
      txn.hierarchyTouched.add(id);
      const previous = txn.touchedParent.has(id)
        ? txn.touchedParent.get(id)!
        : undefined;
      const member = this.isMember(id);
      const parent = member ? rawEngineParent(this.store, id) : undefined;
      if (previous !== undefined || txn.touchedParent.has(id)) {
        txn.touchedByParent.get(previous ?? null)?.delete(id);
        this.patchChildList(txn, previous ?? null, id, null);
        txn.touchedParent.delete(id);
      } else if (this.shadow.has(id)) {
        this.patchChildList(txn, this.shadow.get(id)!.parentId, id, null);
      }
      if (member) {
        txn.touchedParent.set(id, parent!);
        let set = txn.touchedByParent.get(parent!);
        if (!set) txn.touchedByParent.set(parent!, (set = new Set()));
        set.add(id);
        this.patchChildList(
          txn,
          parent!,
          id,
          enginePlacement(this.store, id)?.index ?? '',
        );
      }
    }
    if (txn.needsProjection) return;
    for (const id of hierarchy) {
      if (this.writtenHierarchyNeedsProjection(txn, id)) {
        txn.needsProjection = true;
        txn.childLists.clear();
        return;
      }
    }
  }

  /** Can the written placement of `id` leave the committed forest? */
  private writtenHierarchyNeedsProjection(txn: TxnReads, id: string): boolean {
    if (!this.isMember(id)) {
      // A removed node orphans every member that still names it.
      if (txn.touchedByParent.get(id)?.size) return true;
      for (const child of this.nodeIndex.sortedChildEntriesOf(id))
        if (this.isMember(child.id) && !txn.hierarchyTouched.has(child.id))
          return true;
      return false;
    }
    const parent = rawEngineParent(this.store, id);
    if (parent === null) return false;
    if (parent === id || !this.isMember(parent)) return true;
    const seen = new Set<string>([id]);
    let current: string | null = parent;
    while (current !== null) {
      if (seen.has(current)) return true;
      seen.add(current);
      if (!this.isMember(current)) return true;
      current = txn.hierarchyTouched.has(current)
        ? rawEngineParent(this.store, current)
        : (this.shadow.get(current)?.parentId ?? null);
    }
    return false;
  }

  /** Remove (`index === null`) or insert `id` into a cached child list. */
  private patchChildList(
    txn: TxnReads,
    parentId: string | null,
    id: string,
    index: string | null,
  ): void {
    const list = txn.childLists.get(parentId);
    if (!list) return;
    const at = list.findIndex((entry) => entry.id === id);
    if (at !== -1) list.splice(at, 1);
    if (index === null) return;
    insertChildEntry(list, { id, index });
  }

  private projectionOf(txn: TxnReads): Map<string, string | null> {
    if (txn.projection) return txn.projection;
    const links = new Map<string, { readonly parentId: unknown }>();
    for (const id of this.shadow.keys())
      if (this.isMember(id))
        links.set(id, { parentId: this.rawParentInTxn(txn, id) });
    for (const id of txn.touched)
      if (!links.has(id) && this.isMember(id))
        links.set(id, { parentId: rawEngineParent(this.store, id) });
    txn.projection = projectParentLinks(links);
    return txn.projection;
  }

  private rawParentInTxn(txn: TxnReads, id: string): string | null {
    return txn.hierarchyTouched.has(id) ||
      this.hasProjectedParentLinks ||
      !this.shadowProjectionComplete
      ? rawEngineParent(this.store, id)
      : (this.shadow.get(id)?.parentId ?? null);
  }

  private effectiveParent(txn: TxnReads, id: string): string | null {
    if (txn.needsProjection) return this.projectionOf(txn).get(id) ?? null;
    if (txn.hierarchyTouched.has(id)) return rawEngineParent(this.store, id);
    return this.shadow.get(id)?.parentId ?? null;
  }

  private transactionNode(txn: TxnReads, id: string): BaseNode | undefined {
    if (!txn.touched.has(id) && txn.hierarchyTouched.size === 0)
      return this.shadow.get(id);
    if (!this.isMember(id)) return undefined;
    const node = this.decodePending(txn, id);
    if (!node) return undefined;
    const parentId = this.effectiveParent(txn, id);
    return node.parentId === parentId ? node : { ...node, parentId };
  }

  private decodePending(txn: TxnReads, id: string): BaseNode | null {
    const entry = this.store.pendingEntity('node', id);
    if (!entry) return this.shadow.get(id) ?? null;
    const cached = txn.decoded.get(id);
    if (cached && cached.version === entry.version) return cached.node;
    const prev = this.shadow.get(id);
    const touched = prev && !entry.created ? touchedComponents(entry) : null;
    const view = this.txnView.reset(id);
    const node = touched
      ? rebuildShadow(view, prev, touched)
      : rebuildShadow(view);
    txn.decoded.set(id, { version: entry.version, node });
    return node;
  }

  private transactionChildEntries(
    txn: TxnReads,
    parentId: string | null,
  ): readonly ChildIndexEntry[] {
    const committed = this.nodeIndex.sortedChildEntriesOf(parentId);
    if (txn.hierarchyTouched.size === 0) return committed;
    if (txn.needsProjection) {
      const cached = txn.childLists.get(parentId);
      if (cached) return cached;
      const entries: ChildIndexEntry[] = [];
      for (const [id, parent] of this.projectionOf(txn)) {
        if (parent !== parentId) continue;
        entries.push({
          id,
          index: enginePlacement(this.store, id)?.index ?? '',
        });
      }
      entries.sort(compareChildEntries);
      txn.childLists.set(parentId, entries);
      return entries;
    }
    const cached = txn.childLists.get(parentId);
    if (cached) return cached;
    const touched = txn.touchedByParent.get(parentId);
    let changed = touched !== undefined && touched.size > 0;
    const entries: ChildIndexEntry[] = [];
    for (const entry of committed) {
      if (txn.hierarchyTouched.has(entry.id)) {
        changed = true;
        continue;
      }
      entries.push(entry);
    }
    if (!changed) return committed;
    for (const id of touched ?? [])
      entries.push({ id, index: enginePlacement(this.store, id)?.index ?? '' });
    entries.sort(compareChildEntries);
    txn.childLists.set(parentId, entries);
    return entries;
  }

  // --- Writes --------------------------------------------------------------

  batchUpdate(fn: () => void): void {
    this.assertNotNotifying('batchUpdate');
    this.store.transact(this.origin, fn);
  }

  private write(method: string, fn: () => void): void {
    this.assertNotNotifying(method);
    this.store.transact(this.origin, fn);
  }

  /** The `sys:index` for a node landing at `index` among `parentId`'s
   * children (same rule as the Yjs graph's sibling allocator). */
  private computeIndexAt(
    parentId: string | null,
    index: number | undefined,
  ): string {
    const siblings = this.getChildEntries(parentId);
    if (
      siblings.length === 0 ||
      index === undefined ||
      index >= siblings.length
    ) {
      return indexAfter(siblings[siblings.length - 1]?.index ?? null);
    }
    return indexBetween(
      siblings[index - 1]?.index ?? null,
      siblings[index]?.index ?? null,
    );
  }

  private placementValue(parentId: string | null, index: string): JsonValue {
    const placement: Placement =
      parentId === null
        ? { parentId: this.pageId, parentKind: 'page', index }
        : { parentId, index };
    return placement as unknown as JsonValue;
  }

  addNode(
    node: BaseNode,
    parentId?: string | null,
    index?: number,
    options?: AddNodeOptions,
  ): void {
    this.assertNotNotifying('addNode');
    if (this.store.isLive('node', node.id)) {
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
      decodeCanonicalRadialShape(
        node.components.radialShape.pointCount,
        node.components.radialShape.innerRatio,
      );
    }
    this.store.transact(this.origin, () => {
      const parent = parentId ?? null;
      const sysIndex = this.computeIndexAt(parent, index);
      // Build the node with the engine's own writer into a scratch map, then
      // read it back as compact properties (the migration codec).
      const slot = this.scratch.slot();
      try {
        slot.map.set('node', buildNodeYMap(node, parent, sysIndex, options));
        const yNode = slot.map.get('node') as Y.Map<unknown>;
        populateNestedYTypes(yNode, node);
        const { props, text } = compactPropsOfYNode(yNode, node.id);
        props[COMPACT_PLACEMENT] = this.placementValue(parent, sysIndex);
        if (this.store.exists('node', node.id))
          this.recreate(node.id, props, text);
        else {
          this.store.create('node', node.id, props);
          for (const update of text) this.store.text(node.id, update);
        }
      } finally {
        slot.release();
      }
    });
  }

  /** A tombstoned id written again: a fresh incarnation over the same record. */
  private recreate(
    id: string,
    props: Record<string, JsonValue>,
    text: readonly Uint8Array[],
  ): void {
    // Relocate first, while still deleted: the old parent may be deleted
    // too, and the server restores an entity only under a live owner.
    this.store.set('node', id, COMPACT_PLACEMENT, props[COMPACT_PLACEMENT]!);
    this.store.untombstone('node', id, true);
    const stale: string[] = [];
    this.store.forEachProp('node', id, (key) => {
      if (key !== SYS_TOMBSTONE && !(key in props)) stale.push(key);
    });
    for (const key of stale) this.store.set('node', id, key, undefined);
    for (const [key, value] of Object.entries(props))
      if (key !== COMPACT_PLACEMENT) this.store.set('node', id, key, value);
    if (text.length > 0) this.replaceBody(id, text);
  }

  /** Give a node the body that `entries` (a fresh body log) holds: as its
   * first body, or by replacing the content of the body it already has. */
  private replaceBody(id: string, entries: readonly Uint8Array[]): void {
    const hasHistory =
      this.store.committed.textUpdates(id).length > 0 ||
      this.store.bodies.isMaterialized(id) ||
      this.store.effectiveBatches.some((batch) =>
        batch.ops.some((op) => op.op === 'text' && op.id === id),
      ) ||
      this.store.journal.some(
        (entry) =>
          entry.kind === 'node' &&
          entry.id === id &&
          entry.key === TEXT_JOURNAL_KEY,
      );
    if (!hasHistory) {
      for (const update of entries) this.store.text(id, update);
      return;
    }
    const scratch = new Y.Doc({
      gc: false,
      guid: `compact-text-body-scratch-${id}`,
    });
    for (const update of entries) Y.applyUpdate(scratch, update);
    const json = textFragmentToPmJson(
      scratch.getXmlFragment(TEXT_BODY_FRAGMENT),
    );
    scratch.destroy();
    this.store.noteBodyReplacement(id);
    this.store.bodies.edit(
      id,
      (fragment) => replaceTextBodyContent(fragment, json),
      this.store.transactionOrigin,
    );
  }

  removeNode(id: string): void {
    this.write('removeNode', () => {
      const victims = this.liveDescendants(id);
      victims.push(id);
      for (const victim of victims)
        if (this.isMember(victim)) this.store.tombstone('node', victim);
    });
  }

  private liveDescendants(id: string): string[] {
    const txn = this.readState();
    if (txn === null || txn.hierarchyTouched.size === 0)
      return this.nodeIndex.collectDescendants(id);
    const out: string[] = [];
    visitSceneHierarchy(this.getChildIds(id), (childId) => {
      out.push(childId);
      return this.getChildIds(childId);
    });
    return out;
  }

  removeNodeOnly(id: string): void {
    this.write('removeNodeOnly', () => {
      if (this.isMember(id)) this.store.tombstone('node', id);
    });
  }

  transferSubtreeFrom(
    source: SceneGraphLike,
    id: string,
    parentId: string | null,
    index?: number,
  ): void {
    if (!(source instanceof CompactSceneGraph) || source.store !== this.store)
      throw new Error(
        'Cannot transfer a subtree between different compact documents',
      );
    source.assertNotNotifying('transferSubtreeFrom');
    if (!source.isMember(id))
      throw new Error(`Cannot transfer missing node "${id}"`);
    if (parentId !== null && !this.isMember(parentId))
      throw new Error(`Cannot transfer into missing parent "${parentId}"`);
    // Placement owns page membership for the whole subtree; its body and stable IDs stay untouched.
    this.write('transferSubtreeFrom', () => {
      this.store.set(
        'node',
        id,
        COMPACT_PLACEMENT,
        this.placementValue(parentId, this.computeIndexAt(parentId, index)),
      );
    });
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    this.write('moveNode', () => {
      if (!this.isMember(id)) return;
      const sysIndex = this.computeIndexAt(newParentId, index);
      this.store.set(
        'node',
        id,
        COMPACT_PLACEMENT,
        this.placementValue(newParentId, sysIndex),
      );
    });
  }

  reorderChildren(parentId: string, newOrder: readonly string[]): void {
    let writes = 0;
    this.write('reorderChildren', () => {
      let prev: string | null = null;
      for (const id of newOrder) {
        if (!this.isMember(id)) continue;
        if (this.getNode(id)?.parentId !== parentId) continue;
        const next = indexAfter(prev);
        this.store.set(
          'node',
          id,
          COMPACT_PLACEMENT,
          this.placementValue(parentId, next),
        );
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
    this.write('updateNode', () => {
      if (!this.isMember(id)) return;
      if (partial.name !== undefined)
        this.store.set('node', id, SYS_NAME, partial.name);
      if (partial.type !== undefined)
        this.store.set('node', id, SYS_TYPE, partial.type);
    });
  }

  /** Run one engine node writer against a recording view and store the result. */
  private withWriteView<T>(id: string, fn: (view: NodeStorage) => T): T {
    const view = new CompactNodeWriteView(this.store, id, this.scratch);
    let result: T;
    try {
      result = fn(view.storage);
    } catch (error) {
      view.finish();
      throw error;
    }
    const { sets, textBody } = view.finish();
    for (const [key, value] of sets) this.store.set('node', id, key, value);
    if (textBody) {
      if (!this.hasBody(id)) this.store.set('node', id, TEXT_BODY, true);
      this.replaceBody(id, textBody);
    }
    return result;
  }

  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
    options?: UpdateComponentOptions,
  ): void {
    this.write('updateComponent', () => {
      if (!this.isMember(id)) return;
      let effective = partial;
      // The node's own live body handed back is no replacement.
      if (key === 'text' && 'doc' in partial && this.hasBody(id)) {
        const doc = (partial as { doc?: unknown }).doc;
        if (doc !== undefined && doc === this.store.bodies.fragment(id)) {
          const { doc: _doc, ...rest } = partial as Record<string, unknown>;
          effective = rest as typeof partial;
        }
      }
      this.withWriteView(id, (view) =>
        writeComponentPartial(view, key, effective, options),
      );
    });
  }

  removeComponent(id: string, key: OptionalComponentKey): void {
    if (IS_DEV && key === 'children') {
      const childCount = this.nodeIndex.childSetSize(id);
      if (childCount > 0) {
        throw new Error(
          `SceneGraph.removeComponent('${id}', 'children'): parent still has ${childCount} child(ren); move or remove them first.`,
        );
      }
    }
    this.write('removeComponent', () => {
      if (!this.isMember(id)) return;
      this.withWriteView(id, (view) => clearComponent(view, key));
    });
  }

  removeComponentPropertyValue(id: string, defId: string): void {
    this.write('removeComponentPropertyValue', () => {
      if (!this.isMember(id)) return;
      const key = entryKey(COMPONENT_PROPERTIES, defId);
      if (this.store.has('node', id, key))
        this.store.set('node', id, key, undefined);
    });
  }

  private collectionNodes(
    id: string,
    view: NodeStorage,
  ): Y.Map<Y.Map<unknown>> {
    return {
      get: (nodeId: string) => (nodeId === id ? view : undefined),
    } as unknown as Y.Map<Y.Map<unknown>>;
  }

  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    partial: Partial<CollectionItem<K>>,
  ): void {
    this.write('updateCollectionItem', () => {
      if (
        !this.isMember(nodeId) ||
        !this.store.has(
          'node',
          nodeId,
          itemKey(COLLECTION_KEYS[collection], itemId),
        )
      )
        return;
      this.withWriteView(nodeId, (view) =>
        updateCollectionItemIn(
          this.collectionNodes(nodeId, view),
          nodeId,
          collection,
          itemId,
          partial,
        ),
      );
    });
  }

  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void {
    this.write('replaceCollectionItems', () => {
      if (!this.isMember(nodeId)) return;
      this.withWriteView(nodeId, (view) =>
        replaceCollectionItemsIn(
          this.collectionNodes(nodeId, view),
          nodeId,
          collection,
          items,
        ),
      );
    });
  }

  clearCollectionItemField<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    field: keyof CollectionItem<K> & string,
  ): void {
    this.write('clearCollectionItemField', () => {
      if (
        !this.isMember(nodeId) ||
        !this.store.has(
          'node',
          nodeId,
          itemKey(COLLECTION_KEYS[collection], itemId),
        )
      )
        return;
      this.withWriteView(nodeId, (view) =>
        clearCollectionItemFieldIn(
          this.collectionNodes(nodeId, view),
          nodeId,
          collection,
          itemId,
          field,
        ),
      );
    });
  }

  /** Every compact row carries its id: resolve the view position to it. */
  ensureCollectionItemId<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    _preferredId?: string,
  ): string | undefined {
    if (!this.isMember(nodeId)) return undefined;
    const member = COLLECTION_KEYS[collection];
    if (!this.store.has('node', nodeId, presentKey(member))) return undefined;
    const rows: [string, string][] = [];
    const prefix = `${member}:item:`;
    this.store.forEachProp('node', nodeId, (key, value) => {
      if (!key.startsWith(prefix)) return;
      rows.push([
        decodeURIComponent(key.slice(prefix.length)),
        String((value as Record<string, unknown>)[SYS_INDEX] ?? ''),
      ]);
    });
    rows.sort(([, a], [, b]) => (a < b ? -1 : a > b ? 1 : 0));
    return rows[index]?.[0];
  }

  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): CollectionItem<K> | undefined {
    if (!this.isMember(nodeId)) return undefined;
    const value = this.store.get(
      'node',
      nodeId,
      itemKey(COLLECTION_KEYS[collection], itemId),
    );
    if (value === undefined) return undefined;
    const raw: Record<string, unknown> = {
      ...(value as Record<string, unknown>),
      referenceId: itemId,
    };
    delete raw[SYS_INDEX];
    if (collection === 'strokes') raw.weight = decodeStrokeWeight(raw.weight);
    return raw as unknown as CollectionItem<K>;
  }

  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): string | undefined {
    let id: string | undefined;
    this.write('insertCollectionItem', () => {
      if (!this.isMember(nodeId)) return;
      id = this.withWriteView(nodeId, (view) =>
        insertCollectionItemIn(
          this.collectionNodes(nodeId, view),
          nodeId,
          collection,
          item,
          index,
        ),
      );
    });
    return id;
  }

  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): void {
    this.write('removeCollectionItem', () => {
      if (
        !this.isMember(nodeId) ||
        !this.store.has(
          'node',
          nodeId,
          itemKey(COLLECTION_KEYS[collection], itemId),
        )
      )
        return;
      this.withWriteView(nodeId, (view) =>
        removeCollectionItemIn(
          this.collectionNodes(nodeId, view),
          nodeId,
          collection,
          itemId,
        ),
      );
    });
  }

  /** Every write goes through this graph or the document: nothing to declare. */
  noteComponentWrite(_nodeId: string, _component: keyof NodeComponents): void {}

  // --- Subscriptions -------------------------------------------------------

  subscribeNode(nodeId: string, cb: NodeListener): () => void {
    return this.subscriptions.subscribeNode(nodeId, cb);
  }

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

  private assertNotNotifying(method: string): void {
    if (IS_DEV && this.isNotifying) {
      throw new Error(
        `SceneGraph.${method}() called from inside an observer/hook. ` +
          `Hooks must not synchronously mutate the graph. Defer via queueMicrotask().`,
      );
    }
  }

  // --- Publication ---------------------------------------------------------

  private handleChange(change: DocumentChange): void {
    if (this.destroyed) return;
    this.txnReads = null;
    const batch = this.classify(change);
    if (batch.empty) return;
    const causal = this.subscriptions.hasCausalListeners()
      ? { source: this.classifySource(change.provenance), facts: batch.facts }
      : undefined;

    this.isNotifying = true;
    try {
      const hierarchyChanged = batch.hierarchyChanged;
      const moves =
        hierarchyChanged &&
        !this.hasProjectedParentLinks &&
        this.shadowProjectionComplete
          ? canonicalMoves(
              batch.nodeChanges,
              this.shadow,
              (id) => rawEngineParent(this.store, id),
              (id) => this.nodeIndex.childSetOf(id),
              (id) => typeof this.readView.reset(id).get(SYS_TYPE) === 'string',
            )
          : null;
      const previousParents =
        hierarchyChanged && moves === null
          ? new Map([...this.shadow].map(([id, node]) => [id, node.parentId]))
          : undefined;
      let summary: ShadowChangeSummary;
      try {
        summary = this.applyShadowChanges(batch);
      } catch (error) {
        this.shadowProjectionComplete = false;
        throw error;
      }
      if (previousParents)
        this.applyHierarchyProjection(batch, previousParents);
      else if (moves)
        applyCanonicalMoves(
          batch,
          moves,
          this.shadow,
          this.nodeIndex,
          this.recentChanges,
        );
      if (this.destroyed) return;
      this.invalidateCaches(batch, summary);
      this.fireHooks(batch, summary.hasStructural);
      this.subscriptions.fanOut(
        batch,
        this.recentChanges.currentBatch(),
        (id) => this.shadow.get(id),
        (pid) => this.nodeIndex.sortedChildIdsOf(pid),
        summary.hasStructural,
        causal,
      );
    } finally {
      this.recentChanges.clearBatch();
      this.removedShadows.clear();
      this.isNotifying = false;
    }
  }

  /** Phase 0: classify a document change for this page (the twin of
   * `scanEvents` + `copyChangeFacts` over Yjs events). */
  private classify(change: DocumentChange): CompactObserverBatch {
    const nodeChanges = new Map<string, MutableObserverNodeChange>();
    const fullUpdateNodes = new Set<string>();
    const parentChanges = new Set<string>();
    const reparented: ObserverBatch['reparented'] = new Map();
    const parentsWithReorder = new Set<string | null>();
    const parentsAffected = new Set<string | null>();
    const addedFacts: SceneChangeFact[] = [];
    const keyFacts: SceneChangeFact[] = [];
    let transformOnly = true;
    let touchedCount = 0;
    let hierarchyChanged = false;

    const candidates: { id: string; entry: EntityChange | null }[] = [];
    const seen = new Set<string>();
    for (const entry of change.entities.values()) {
      if (entry.kind !== 'node') continue;
      candidates.push({ id: entry.id, entry });
      seen.add(entry.id);
    }
    // A subtree moved between pages: its descendants enter or leave too.
    for (const entry of change.entities.values()) {
      if (entry.kind !== 'node' || !entry.keys.has(COMPACT_PLACEMENT)) continue;
      const was = this.shadow.has(entry.id);
      const now = this.isMember(entry.id);
      if (was === now && (now || this.store.pageOf(entry.id) !== this.pageId))
        continue;
      for (const descendant of this.store.rawDescendantIds(entry.id)) {
        if (seen.has(descendant)) continue;
        seen.add(descendant);
        candidates.push({ id: descendant, entry: null });
      }
    }
    for (const nodeId of change.text.keys()) {
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);
      candidates.push({ id: nodeId, entry: null });
    }
    for (const nodeId of change.rebuiltBodies) {
      if (seen.has(nodeId)) continue;
      seen.add(nodeId);
      candidates.push({ id: nodeId, entry: null });
    }

    for (const { id, entry } of candidates) {
      const was = this.shadow.has(id);
      const now = this.isMember(id);
      if (!was && !now) {
        // A record that came and went inside the change still touched the
        // page's node set (a Yjs node-map event with no net key).
        if (
          entry &&
          (entry.created || entry.removed || entry.keys.has(SYS_TOMBSTONE))
        )
          transformOnly = false;
        continue;
      }
      if (!was && now) {
        transformOnly = false;
        hierarchyChanged = true;
        fullUpdateNodes.add(id);
        nodeChanges.set(id, {
          op: 'added',
          touched: undefined,
          positionOnly: undefined,
        });
        parentsAffected.add(rawEngineParent(this.store, id));
        addedFacts.push({ kind: 'node', nodeId: id, change: 'added' });
        continue;
      }
      if (was && !now) {
        transformOnly = false;
        hierarchyChanged = true;
        fullUpdateNodes.add(id);
        nodeChanges.set(id, {
          op: 'removed',
          touched: undefined,
          positionOnly: undefined,
        });
        parentsAffected.add(this.shadow.get(id)?.parentId ?? null);
        addedFacts.push({ kind: 'node', nodeId: id, change: 'removed' });
        continue;
      }
      if (
        entry &&
        entry.liveBefore &&
        entry.removed &&
        entry.keys.has(SYS_TOMBSTONE)
      ) {
        // Removed and written again inside one change: a replaced record.
        transformOnly = false;
        hierarchyChanged = true;
        fullUpdateNodes.add(id);
        nodeChanges.set(id, {
          op: 'recreated',
          touched: undefined,
          positionOnly: undefined,
        });
        parentsAffected.add(this.shadow.get(id)?.parentId ?? null);
        parentsAffected.add(rawEngineParent(this.store, id));
        addedFacts.push({ kind: 'node', nodeId: id, change: 'replaced' });
        continue;
      }
      const prefixes = new Set<keyof NodeComponents>();
      let positionOnly: boolean | undefined;
      let any = false;
      const replacedMembers = new Set<string>();
      if (entry) {
        for (const key of entry.keys.keys()) {
          const member = nestedMemberOf(key);
          if (member !== null && key === presentKey(member))
            replacedMembers.add(member);
        }
        const bodyReplaced = entry.keys.has(TEXT_BODY);
        let directNet = 0;
        let directNone = 0;
        const factsSeen = new Set<string>();
        const fact = (signature: string, value: SceneChangeFact) => {
          if (factsSeen.has(signature)) return;
          factsSeen.add(signature);
          keyFacts.push(value);
        };
        for (const [key, before] of entry.keys) {
          any = true;
          if (
            before === undefined &&
            this.store.get('node', id, key) === undefined
          ) {
            // Written and removed again: the record was touched, nothing more.
            // A row / entry of a member that existed throughout still names
            // its component (an edit inside an existing Yjs collection does);
            // a member created and removed again does not. A plain key only
            // matters when it is the node's ONLY direct write (a Yjs map event
            // with no net key).
            const member = nestedMemberOf(key);
            if (
              member !== null &&
              key !== presentKey(member) &&
              this.store.has('node', id, presentKey(member))
            ) {
              prefixes.add(componentPrefixOf(key)!);
              transformOnly = false;
            } else directNone++;
            continue;
          }
          if (nestedMemberOf(key) === null) directNet++;
          if (key === COMPACT_PLACEMENT) {
            transformOnly = false;
            fullUpdateNodes.add(id);
            parentChanges.add(id);
            const oldParent = this.shadow.get(id)?.parentId ?? null;
            const parentId = rawEngineParent(this.store, id);
            parentsAffected.add(oldParent);
            parentsAffected.add(parentId);
            parentsWithReorder.add(oldParent);
            if (oldParent !== parentId)
              reparented.set(id, { previousParentId: oldParent, parentId });
            if (this.parentLinkChanged(id)) hierarchyChanged = true;
            fact('placement', {
              kind: 'placement',
              nodeId: id,
              parent: true,
              order: true,
            });
            continue;
          }
          const positionKey = key === TRANSFORM_X || key === TRANSFORM_Y;
          const component = positionKey ? 'transform' : componentPrefixOf(key);
          if (component === null) {
            fullUpdateNodes.add(id);
            transformOnly = false;
            fact(`meta:${key}`, {
              kind: 'meta',
              nodeId: id,
              field:
                key === SYS_NAME ? 'name' : key === SYS_TYPE ? 'type' : 'other',
            });
            continue;
          }
          if (component !== 'transform') transformOnly = false;
          if (positionKey || key.startsWith('transform:'))
            positionOnly = (positionOnly ?? true) && positionKey;
          prefixes.add(component);
          const member = nestedMemberOf(key);
          if (member !== null) {
            const replaced = replacedMembers.has(member);
            // A row / entry edited back to what it held (a field set and
            // cleared again) touches the node but changes nothing a fact
            // names, as a Yjs map event with no net key change.
            if (
              !replaced &&
              unchangedEntry(entry, key, this.store.get('node', id, key))
            )
              continue;
            if (
              !replaced &&
              COMPACT_NESTED_MAPS.has(member) &&
              key !== presentKey(member)
            ) {
              // A Yjs graph reads an edited nested map's ENTRY names as node
              // keys (a value-source target `transform:x` touches transform
              // and keeps position precision); the twin reads them the same.
              const name = decodeURIComponent(key.slice(member.length + 7));
              const namePosition = name === TRANSFORM_X || name === TRANSFORM_Y;
              const named = namePosition
                ? 'transform'
                : componentPrefixOf(name);
              if (namePosition || name.startsWith('transform:'))
                positionOnly = (positionOnly ?? true) && namePosition;
              if (named) prefixes.add(named);
            }
            const collection = COLLECTION_FACT.get(member);
            if (collection)
              fact(`c:${member}:${replaced}`, {
                kind: 'collection',
                nodeId: id,
                collection,
                replaced,
              });
            else
              fact(`f:${member}:${replaced}`, {
                kind: 'field',
                nodeId: id,
                component,
                field: null,
                replaced,
              });
            continue;
          }
          if (key === TEXT_BODY) {
            fact('text:replaced', {
              kind: 'textBody',
              nodeId: id,
              replaced: true,
              content: false,
              formats: [],
            });
            continue;
          }
          const colon = key.indexOf(':');
          fact(`k:${key}`, {
            kind: 'field',
            nodeId: id,
            component,
            field: colon === -1 ? null : key.slice(colon + 1),
            replaced: true,
          });
        }
        if (directNone > 0 && directNet === 0) transformOnly = false;
        if (change.text.has(id) && !bodyReplaced) {
          const effect = change.text.get(id) ?? null;
          any = true;
          transformOnly = false;
          prefixes.add('text');
          fact('text:edit', {
            kind: 'textBody',
            nodeId: id,
            replaced: false,
            content: effect === null || effect.content,
            formats: effect === null ? [] : [...effect.formats],
          });
        }
      } else if (change.text.has(id)) {
        const effect = change.text.get(id) ?? null;
        any = true;
        transformOnly = false;
        prefixes.add('text');
        keyFacts.push({
          kind: 'textBody',
          nodeId: id,
          replaced: false,
          content: effect === null || effect.content,
          formats: effect === null ? [] : [...effect.formats],
        });
      }
      if (change.rebuiltBodies.has(id)) {
        any = true;
        transformOnly = false;
        prefixes.add('text');
        keyFacts.push({
          kind: 'textBody',
          nodeId: id,
          replaced: true,
          content: false,
          formats: [],
        });
      }
      if (!any) continue;
      touchedCount++;
      const placementOnly =
        entry?.keys.size === 1 &&
        entry.keys.has(COMPACT_PLACEMENT) &&
        prefixes.size === 0;
      nodeChanges.set(id, {
        op: 'touched',
        touched: prefixes,
        positionOnly,
        placementOnly,
      });
    }

    // A node created and removed inside the change still touched the page's
    // node set (a Yjs node-map event with no net key).
    for (const key of change.transient ?? [])
      if (key.startsWith('node\u0000')) transformOnly = false;
    return {
      transformOnly: transformOnly && nodeChanges.size > 0,
      nodeChanges,
      touchedCount,
      fullUpdateNodes,
      parentChanges,
      reparented,
      parentsWithReorder,
      parentsAffected,
      empty: nodeChanges.size === 0,
      hierarchyChanged,
      facts: [...addedFacts, ...keyFacts],
    };
  }

  /** Did the change move the node's RAW parent link? */
  private parentLinkChanged(id: string): boolean {
    if (this.hasProjectedParentLinks || !this.shadowProjectionComplete)
      return true;
    const previous = this.shadow.get(id);
    return !previous || rawEngineParent(this.store, id) !== previous.parentId;
  }

  private applyShadowChanges(batch: CompactObserverBatch): ShadowChangeSummary {
    let xyMetadata = batch.nodeChanges.size > 0;
    let hasStructural = false;
    for (const [id, change] of batch.nodeChanges) {
      const { op, touched: prefixes, positionOnly: precision } = change;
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
          const node = rebuildShadow(this.readView.reset(id));
          if (!node) {
            this.shadowProjectionComplete = false;
            this.recentChanges.recordChanged(id, true, prev);
            break;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id, true, prev);
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'added': {
          const node = rebuildShadow(this.readView.reset(id));
          if (!node) {
            this.shadowProjectionComplete = false;
            continue;
          }
          this.shadow.set(id, node);
          this.nodeIndex.indexAdd(id, node.parentId ?? null);
          this.recentChanges.recordChanged(id, true);
          batch.parentsWithReorder.add(node.parentId ?? null);
          break;
        }
        case 'touched': {
          const prev = this.shadow.get(id);
          const fullUpdate = batch.fullUpdateNodes.has(id);
          const positionOnly =
            this.shadowProjectionComplete &&
            prev !== undefined &&
            !fullUpdate &&
            prefixes?.size === 1 &&
            prefixes.has('transform') &&
            precision === true;
          const view = this.readView.reset(id);
          const next = positionOnly
            ? rebuildPositionShadow(view, prev)
            : rebuildShadow(view, prev, prefixes);
          if (!next) {
            this.shadowProjectionComplete = false;
            continue;
          }
          const siblingOrderOnly =
            change.placementOnly === true &&
            this.shadowProjectionComplete &&
            prev !== undefined &&
            prev.parentId === next.parentId;
          if (prev) next.parentId = prev.parentId;
          this.shadow.set(id, next);
          this.recentChanges.recordTouchedChange(
            id,
            prefixes,
            precision,
            fullUpdate,
            prev,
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

  private applyHierarchyProjection(
    batch: CompactObserverBatch,
    previousParents: ReadonlyMap<string, string | null>,
  ): void {
    const parents = projectParentLinks(this.shadow, (id) =>
      rawEngineParent(this.store, id),
    );
    this.hasProjectedParentLinks = false;
    batch.reparented.clear();
    for (const [id, node] of this.shadow) {
      const parentId = parents.get(id) ?? null;
      if (rawEngineParent(this.store, id) !== parentId)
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

  private invalidateCaches(
    batch: CompactObserverBatch,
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
    this.nodeIndex.invalidateBatch(batch);
  }

  private fireHooks(batch: CompactObserverBatch, hasStructural: boolean): void {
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
    batch: CompactObserverBatch,
    hooks: NodeLifecycleHooks,
    hasStructural: boolean,
  ): void {
    if (hasStructural) {
      for (const [id, { op }] of batch.nodeChanges) {
        if (op === 'removed' || op === 'recreated') {
          const prev = this.removedShadows.get(id);
          if (prev)
            safeCall(`[SceneGraph] onNodeRemoved hook failed for ${id}`, () =>
              hooks.onNodeRemoved?.(id, prev),
            );
        }
      }
      for (const [id, { op }] of batch.nodeChanges) {
        if (op === 'added' || op === 'recreated') {
          const n = this.shadow.get(id);
          if (n)
            safeCall(`[SceneGraph] onNodeAdded hook failed for ${id}`, () =>
              hooks.onNodeAdded?.(n),
            );
        }
      }
    }
    for (const [id, change] of batch.nodeChanges) {
      if (change.touched === undefined) continue;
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
      for (const p of change.touched) {
        try {
          hooks.onComponentChanged?.(id, p);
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

interface CompactObserverBatch extends ObserverBatch {
  readonly nodeChanges: Map<string, MutableObserverNodeChange>;
  readonly hierarchyChanged: boolean;
  readonly facts: readonly SceneChangeFact[];
}

/**
 * A row / entry the change left as it found it, AND whose writes only added
 * fields they removed again: a Yjs map reports no key for those. A field that
 * existed before and was overwritten (even back to its value) is reported.
 */
function unchangedEntry(
  entry: EntityChange,
  key: string,
  now: unknown,
): boolean {
  const before = entry.keys.get(key);
  if (!jsonEqual(before, now)) return false;
  const fields = entry.fields?.get(key);
  if (!fields || typeof before !== 'object' || before === null) return true;
  for (const field of fields)
    if ((before as Record<string, unknown>)[field] !== undefined) return false;
  return true;
}

/** Components a transaction wrote on a node, or `null` for a full decode. */
function touchedComponents(
  entry: EntityChange,
): ReadonlySet<keyof NodeComponents> | null {
  const touched = new Set<keyof NodeComponents>();
  for (const key of entry.keys.keys()) {
    if (key === SYS_TYPE || key === SYS_TOMBSTONE) return null;
    const component = componentPrefixOf(key);
    if (component !== null) touched.add(component);
  }
  return touched;
}
