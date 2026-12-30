import type { CausalAllListener } from './SceneGraph';
import type { PageComponentSources } from './ComponentIndexReader';
import type { RecentNodeChange } from './RecentChanges';
import type { NameUsage } from './NodeNames';
import type { NodePlacement } from './nodePlacement';
import type { SceneChangeReader } from './SceneChangeReader';
import type { SceneTextBodyAccess } from './textBodyAccess';
import type { Fill, Stroke, Effect } from '@repo/paint';
import type {
  BaseNode,
  NodeComponents,
  OptionalComponentKey,
} from '../nodes/types';

/**
 * Array-backed components on a node, as a VALUE so callers can iterate them.
 *
 * Every consumer that walks "all the collections" walks this one list, and the
 * type below is derived from it, so a fourth collection is added in one place
 * and cannot be missed by a loop or a test fixture that spelled the set out by
 * hand. The branch that added instance overrides shipped exactly that bug: an
 * arbitrary generated two of the three, leaving the third never exercised.
 */
export const COLLECTION_KEYS = ['fills', 'strokes', 'effects'] as const;

/** Array-backed components on a node. Individual entries must be edited
 *  through the dedicated `*CollectionItem` methods: generic
 *  `updateComponent` does NOT patch these. */
export type CollectionKey = (typeof COLLECTION_KEYS)[number];

export type CollectionItem<K extends CollectionKey> = K extends 'fills'
  ? Fill
  : K extends 'strokes'
    ? Stroke
    : K extends 'effects'
      ? Effect
      : never;

export interface AddNodeOptions {
  /**
   * Preserve fractional x/y while retaining the normal whole-unit rounding
   * for width/height. This narrow escape hatch exists for discrete creation
   * centered on an exact pointer position; ordinary adds and transform writes
   * keep the engine's whole-world-pixel invariant.
   */
  preserveFractionalPosition?: boolean;
  /** Restore an exact persisted transform, including derived fractional size. */
  preserveFractionalTransform?: boolean;
}

export interface UpdateComponentOptions {
  /** Preserve exact derived layout geometry at the current Flex write seam. */
  readonly preserveFractionalTransform?: boolean;
}

/** Minimal page-qualified scene capability for one multi-page mutation. */
export interface SceneGraphsByPage {
  getPageIds(): readonly string[];
  scene(pageId: string): SceneGraphLike;
}

/** Optional causal observer capability. Read-only/resolved adapters may omit it;
 * consumers without this capability must treat derived results as unowned. */
export interface SceneGraphCausalSubscription {
  subscribeAll(
    cb: CausalAllListener,
    options: { readonly causal: true },
  ): () => void;
}

/**
 * Structural scene-graph interface used by helpers that don't need the
 * concrete `SceneGraph` class. Engine helpers (`getNodeWorldBounds`,
 * `hitTest`, `resolveChildrenIds`, …) accept this so callers can in
 * principle plug in a different graph implementation (test doubles, etc.).
 *
 * Lists only the read-side surface plus the handful of write verbs the
 * helpers invoke. Callers that need the richer subscription API should
 * use the concrete `SceneGraph` type.
 */
export interface SceneGraphLike extends SceneTextBodyAccess {
  // --- Text bodies (declared on `SceneTextBodyAccess`) ---
  //
  // A text node's rich-text body is reached ONLY through these four verbs:
  //   editTextBody(nodeId, edit): edit the body in place through a
  //     `TextBodyHandle`. Runs inside the caller's open transaction and marks
  //     the node changed with a `textBody` fact, exactly as any nested body
  //     write does. `false` when the node has no body.
  //   readTextBody(nodeId): the body's content as PM JSON.
  //   getTextBodyRevision(nodeId): changes with every body change from any
  //     writer; caches key on `(nodeId, revision)`, never fragment identity.
  //   textBodyFragment(nodeId): the live fragment, for binding an editor
  //     (ySyncPlugin) and for read-only position helpers. Never write to it.
  // `node.components.text.doc` on a node VALUE is for reading only.

  // --- Reads ---
  getNode(id: string): BaseNode | undefined;
  /** Authoritative parent and transform, including earlier same-batch writes.
   * Read-only projections must derive this through their own node projection. */
  getNodePlacement?(id: string): NodePlacement | undefined;
  /**
   * LIVE node value, correct even mid-write-batch before the observer has
   * rebuilt the shadow. Prefer `getNode` unless a caller must read its own
   * same-batch add/update/remove.
   */
  getNodeLive(id: string): BaseNode | undefined;
  getParent(id: string): BaseNode | null;
  getChildren(id: string): BaseNode[];
  /** Page-qualified component lookup supplied by the owning document. */
  getComponentSources?(): PageComponentSources | null;
  /** Immutable authored sibling order. Unavailable for transaction-local or projected hierarchies. */
  captureSettledChildOrder?():
    ReadonlyMap<string | null, readonly string[]> | undefined;
  /** Reference-stable id array outside writes; cached until the parent's child
   *  set changes. During an active write transaction it reflects earlier
   *  same-transaction mutations. Pass `null` for the root list. */
  getChildIds(parentId: string | null): readonly string[];
  /**
   * LIVE child ids of `parentId`: correct even mid-write-batch, BEFORE the
   * observer has rebuilt the `byParent` shadow index. Reads the authoritative
   * parent-link state directly when inside an outer transaction, so a caller
   * that just moved/removed a child within a coalescing `doc.atomic` sees the
   * up-to-date set. Outside a write batch it matches `getChildIds`. Retained as
   * the explicit membership-read API for mutation helpers such as pruning. */
  getChildIdsLive(parentId: string | null): readonly string[];
  /** Sorted (id, fractional index) pairs for the children of `parentId`. */
  getChildEntries(
    parentId: string | null,
  ): readonly { readonly id: string; readonly index: string }[];
  getAncestors(id: string): BaseNode[];
  getDescendants(id: string): BaseNode[];
  getRootIds(): readonly string[];
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  /** Exact size of this read view when available without enumerating its nodes. */
  getNodeCount?(): number | undefined;
  /** Live names only, without materializing node components during a write. */
  getNodeNames?(): Iterable<string>;
  /** Snapshot for one synchronous naming action. Release it in finally.
   * Undefined means that only the live name stream is authoritative. */
  acquireNodeNames?(): NameUsage | undefined;
  getVersion(): number;
  /** Whether reads answer exactly what `getVersion` has counted. False while a
   * write is open: reads already see it, and it is counted when it closes.
   * Reuse across reads by version needs `true`, so an absent method means no reuse. */
  readsMatchVersion?(): boolean;
  /** Changes when node membership, parentage, or sibling ordering changes. */
  getStructuralVersion?(): number;
  /** Atomically drain membership, touched prefixes and transform precision
   * accumulated across observer batches since the previous polling drain. */
  getRecentNodeChanges(): ReadonlyMap<string, RecentNodeChange>;
  /** Whether precise transform reuse is still backed by complete hydration.
   * A failed observer may revoke this without advancing the graph version. */
  hasCompleteShadowProjection?(): boolean;

  /** Independent pending delivery. previousFor retains the prior node on the first relevant
   * edit, while its projection is complete. Dispose the reader on rebind/close. */
  createChangeReader?(
    previousFor?: ReadonlySet<keyof NodeComponents>,
  ): SceneChangeReader;

  // --- Writes ---
  addNode(
    node: BaseNode,
    parentId?: string | null,
    index?: number,
    options?: AddNodeOptions,
  ): void;
  removeNode(id: string): void;
  /**
   * Delete only this node's own Y.Map entry: does NOT traverse or delete
   * descendants. Safe to call when all children have already been moved away
   * (e.g. inside `unwrapContainer`), including inside an outer Yjs transaction
   * where the `byParent` shadow index is stale and `removeNode` would
   * incorrectly collect already-reparented children.
   */
  removeNodeOnly(id: string): void;
  moveNode(id: string, newParentId: string | null, index?: number): void;
  /** Move an existing subtree from another page graph, preserving its document identities. */
  transferSubtreeFrom(
    source: SceneGraphLike,
    id: string,
    parentId: string | null,
    index?: number,
  ): void;
  reorderChildren(parentId: string, newOrder: readonly string[]): void;
  updateNode(
    id: string,
    partial: Partial<Pick<BaseNode, 'name' | 'type'>>,
  ): void;
  updateComponent<K extends keyof NodeComponents>(
    id: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
    options?: UpdateComponentOptions,
  ): void;
  removeComponent<K extends OptionalComponentKey>(id: string, key: K): void;
  /** Delete one key from the existing componentProperties Y.Map. */
  removeComponentPropertyValue(id: string, defId: string): void;

  /*
   * Collection items (fills, strokes, effects) are addressed by IDENTITY,
   * their `referenceId`, never by sorted position: a position is one
   * replica's view and names a neighbour once a peer inserts or removes a
   * sibling. Every stored item carries an id; see `collectionItems.ts` for
   * minting and for legacy rows persisted without one.
   */

  /**
   * Patch the item `itemId` inside an array-backed component. Individual-field
   * updates preserve CRDT semantics: concurrent peer edits to other items /
   * other fields of the same item merge cleanly. `undefined` values are
   * skipped; the id itself is immutable (a `referenceId` in the patch is
   * ignored). No-op when no item carries the id.
   */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    partial: Partial<CollectionItem<K>>,
  ): void;
  /** Replace the complete ordered collection in one CRDT transaction. Items
   *  keep their own ids; an item without one (or repeating an earlier item's)
   *  is minted a fresh one. */
  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void;
  /** Insert a new item at sort-order `index` (appended when omitted) and
   *  return the id it was stored under: its own `referenceId` unless absent
   *  or already used by a sibling, in which case a fresh one is minted.
   *  `undefined` when the node does not exist. */
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): string | undefined;
  /** Remove the item `itemId`. No-op when no item carries the id. */
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): void;
  /** Delete a single optional field from the item `itemId` (the field
   *  disappears rather than being set to `undefined`). `referenceId` is not
   *  clearable. */
  clearCollectionItemField<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    field: keyof CollectionItem<K> & string,
  ): void;
  /**
   * Resolve the item at sort-order `index`, the position a caller's VIEW
   * shows it at, to its id, reading the live CRDT state. A legacy row stored
   * without an id is stamped first: with `preferredId` when given and unused
   * by a sibling, otherwise with an id every replica derives identically.
   * Returns the row's id (which differs from `preferredId` when the row was
   * already stamped), or `undefined` when there is no item at `index`.
   *
   * The ONE positional entry point: translate once, at the moment a view
   * position becomes an intent, then address the item by the returned id.
   */
  ensureCollectionItemId<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    preferredId?: string,
  ): string | undefined;
  /**
   * Read the item `itemId` from the live CRDT state, so it reflects writes
   * queued earlier in the SAME transaction (the shadow hasn't rebuilt yet).
   * Use it when a write must compose on top of an earlier same-transaction
   * write, or to ask whether an item exists right now. `undefined` when no
   * item carries the id.
   */
  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): CollectionItem<K> | undefined;

  // --- Batching ---
  batchUpdate(fn: () => void): void;
}
