import type { CausalAllListener } from './SceneGraph';
import type { RecentNodeChange } from './RecentChanges';
import type { NodePlacement } from './nodePlacement';
import type { SceneChangeReader } from './SceneChangeReader';
import type { Fill, Stroke, Effect } from '@repo/paint';
import type {
  BaseNode,
  SceneNodeSnapshot,
  NodeComponents,
  OptionalComponentKey,
} from '../nodes/types';

/**
 * Array-backed components on a node, as a VALUE so callers can iterate them.
 *
 * Every consumer that walks "all the collections" walks this one list, and the
 * type below is derived from it — so a fourth collection is added in one place
 * and cannot be missed by a loop or a test fixture that spelled the set out by
 * hand. The branch that added instance overrides shipped exactly that bug: an
 * arbitrary generated two of the three, leaving the third never exercised.
 */
export const COLLECTION_KEYS = ['fills', 'strokes', 'effects'] as const;

/** Array-backed components on a node. Individual entries must be edited
 *  through the dedicated `*CollectionItem` methods — generic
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
  /** Reconcile derived transforms after canonical normalization; authored setters
   * otherwise retain their explicit-write semantics. */
  readonly reconcileTransform?: boolean;
  /** A prepared reparent owns explicit x/y even when their final numbers match. */
  readonly authoredPosition?: boolean;
  /** Preserve exact derived layout geometry at the current Flex write seam. */
  readonly preserveFractionalTransform?: boolean;
}

export interface BatchUpdateOptions {
  /** Reject a prepared native mutation if its source or transaction entry changed. */
  readonly expectedVersion: number;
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
export interface SceneGraphLike {
  // --- Reads ---
  getNode(id: string): SceneNodeSnapshot | undefined;
  /** Authoritative parent and transform, including earlier same-batch writes.
   * Read-only projections must derive this through their own node projection. */
  getNodePlacement?(id: string): NodePlacement | undefined;
  /**
   * LIVE node value, correct even mid-write-batch before the observer has
   * rebuilt the shadow. Prefer `getNode` unless a caller must read its own
   * same-batch add/update/remove.
   */
  getNodeLive(id: string): SceneNodeSnapshot | undefined;
  getParent(id: string): SceneNodeSnapshot | null;
  /** Fresh caller-owned list containing immutable current node values. */
  getChildren(id: string): SceneNodeSnapshot[];
  /** Reference-stable id array outside writes; cached until the parent's child
   *  set changes. During an active write transaction it reflects earlier
   *  same-transaction mutations. Pass `null` for the root list. */
  getChildIds(parentId: string | null): readonly string[];
  /**
   * LIVE child ids of `parentId` — correct even mid-write-batch, BEFORE the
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
  getAncestors(id: string): SceneNodeSnapshot[];
  getDescendants(id: string): SceneNodeSnapshot[];
  getRootIds(): readonly string[];
  getAllNodes(): ReadonlyMap<string, SceneNodeSnapshot>;
  /** Live names only, without materializing node components during a write. */
  getNodeNames?(): Iterable<string>;
  getVersion(): number;
  /** Changes when node membership, parentage, or sibling ordering changes. */
  getStructuralVersion?(): number;
  /** Atomically drain membership, touched prefixes and transform precision
   * accumulated across observer batches since the previous polling drain. */
  getRecentNodeChanges(): ReadonlyMap<string, RecentNodeChange>;
  /** Whether precise transform reuse is still backed by complete hydration.
   * A failed observer may revoke this without advancing the graph version. */
  hasCompleteShadowProjection?(): boolean;

  /** Independent pending delivery for a long-lived consumer; dispose on rebind/close. */
  createChangeReader?(): SceneChangeReader;

  // --- Writes ---
  addNode(
    node: BaseNode,
    parentId?: string | null,
    index?: number,
    options?: AddNodeOptions,
  ): void;
  /** Co-create a fresh container and adopt children in the supplied order.
   * Foreign graphs may omit this native bulk capability; callers then use
   * addNode + moveNode within the same batch. Child local transforms are unchanged. */
  addNodeWithReparentedChildren?(
    node: BaseNode,
    parentId: string | null,
    index: number | undefined,
    orderedChildIds: readonly string[],
    options?: AddNodeOptions,
  ): void;
  removeNode(id: string): void;
  /**
   * Delete only this node's own Y.Map entry — does NOT traverse or delete
   * descendants. Safe to call when all children have already been moved away
   * (e.g. inside `unwrapContainer`), including inside an outer Yjs transaction
   * where the `byParent` shadow index is stale and `removeNode` would
   * incorrectly collect already-reparented children.
   */
  removeNodeOnly(id: string): void;
  moveNode(id: string, newParentId: string | null, index?: number): void;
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

  /**
   * Patch a single item inside an array-backed component (fills, strokes,
   * effects). `index` refers to the item's position in sort order.
   * Individual-field updates preserve CRDT semantics — concurrent peer
   * edits to other items / other fields of the same item merge cleanly.
   */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    partial: Partial<CollectionItem<K>>,
  ): void;
  /** Replace the complete ordered collection in one CRDT transaction. */
  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void;
  /** Insert a new item into an array-backed component. When `index` is
   *  omitted, the item is appended at the end. */
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void;
  /** Remove an item from an array-backed component by sort-order index. */
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void;
  /** Delete a single optional field from a collection item (the field
   *  disappears rather than being set to `undefined`). */
  clearCollectionItemField<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
    field: keyof CollectionItem<K> & string,
  ): void;
  /**
   * Find a collection item's sort-order index by its `referenceId`. Reads
   * directly from the CRDT state — safe to call within a nested Yjs
   * transaction before the shadow has rebuilt (where shadow-based lookups
   * would miss items just-stamped in the same transaction). Returns `-1`
   * when the collection is absent or no item carries that key.
   */
  findCollectionItemIndex<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemKey: string,
  ): number;
  /**
   * Read one collection item at its sort-order `index` from the live CRDT
   * state — so it reflects writes queued earlier in the SAME Yjs transaction
   * (the shadow hasn't rebuilt yet). The read companion to
   * `updateCollectionItem`; use it when a write must compose on top of an
   * earlier same-transaction write. Returns `undefined` when the collection or
   * index is absent.
   */
  getCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): CollectionItem<K> | undefined;

  // --- Batching ---
  batchUpdate(fn: () => void, options?: BatchUpdateOptions): void;
  /** Run a synchronous mutation against a stable published cohort. The snapshot
   * precedes this callback's writes; callers must account for their own changes.
   * Run the live fallback when publication or transaction entry is incomplete,
   * or needsBatch finds no work. needsBatch is read-only and runs before opening
   * a transaction. Projected adapters must own this capability or omit it. */
  batchUpdateWithPublishedNodes?<T>(
    calculate: (nodes: ReadonlyMap<string, SceneNodeSnapshot>) => T,
    fallback: () => T,
    needsBatch: () => boolean,
  ): T;
}
