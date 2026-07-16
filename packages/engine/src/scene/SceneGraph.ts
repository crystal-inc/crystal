/**
 * Yjs-backed SceneGraph adapter. Public API matches the prior
 * `@repo/engine/scene/SceneGraph` closely so consumers (renderer, hooks)
 * don't see the switch.
 *
 * Backing store: `ydoc.getMap<Y.Map<unknown>>(nodesMapName)` — one Y.Map per
 * node with prefixed keys (§3.4). POJO shadow cache (§4.3) keyed by node id
 * with structural sharing across component slots (§4.3.1).
 *
 * Observer pipeline (§4.5): single `observeDeep` on the nodes map; phase-1
 * rebuild shadows and byParent index; phase-2 fire lifecycle hooks; phase-3
 * fan out to subscribers. `isNotifying` guards against synchronous
 * re-entrant writes from hooks.
 */

import * as Y from 'yjs';
import type { BaseNode, NodeComponents, OptionalComponentKey } from '../nodes/types';
import { roundTransform } from '../nodes/roundTransform';
import { hydrateTextFragment, textFragmentToPmJson } from '../nodes/text/textDocFragment';
import type { CollectionKey, CollectionItem } from './SceneGraphLike';
import type { NodeLifecycleHooks } from './NodeLifecycleHooks';
import { transact } from '../crdt/transact';
import { rebuildShadow } from './shadow';
import {
  APPEARANCE_BLEND_MODE,
  APPEARANCE_LOCKED,
  APPEARANCE_OPACITY,
  APPEARANCE_VISIBLE,
  ARROWHEADS_END,
  ARROWHEADS_START,
  VALUE_SOURCES,
  CHILDREN_CLIP,
  CHILDREN_LAYOUT,
  CONSTRAINTS_PRESENT,
  CONSTRAINTS_HORIZONTAL,
  CONSTRAINTS_VERTICAL,
  LAYOUT_CHILD,
  LAYOUT_GRIDS_PRESENT,
  LAYOUT_GRID_ROW_PREFIX,
  LAYOUT_GRID_ORDER_PREFIX,
  COMPONENT_IS_COMPONENT,
  COMPONENT_PROPERTIES,
  COMPONENT_PROPERTY_DEFS_PRESENT,
  COMPONENT_PROPERTY_DEF_PREFIX,
  COMPONENT_PROPERTY_DEF_ORDER_PREFIX,
  componentPropertyDefKey,
  COMPONENT_PROPERTY_REF_CHARACTERS,
  COMPONENT_PROPERTY_REF_MAIN_COMPONENT,
  COMPONENT_PROPERTY_REF_VISIBLE,
  COMPONENT_SET_DEFAULT_VARIANT_ID,
  CORNER_RADIUS,
  CORNER_SMOOTHING,
  EFFECTS,
  EXPORT_SETTINGS_PRESENT,
  EXPORT_SETTING_ROW_PREFIX,
  EXPORT_SETTING_ORDER_PREFIX,
  FILLS,
  IMAGE_ADJUSTMENTS,
  IMAGE_CROP,
  IMAGE_FIT,
  IMAGE_SRC,
  IMAGE_TILE_SCALE,
  INSTANCE_ACTIVE_VARIANT_ID,
  INSTANCE_MAIN_COMPONENT_ID,
  MODE_OVERRIDES,
  PATH,
  POINTS,
  RADIAL_SHAPE_INNER_RATIO,
  RADIAL_SHAPE_POINT_COUNT,
  STROKES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  SYS_VERSION,
  TEXT_AUTO_RESIZE,
  TEXT_DOC,
  TEXT_HANGING_LIST,
  TEXT_HANGING_PUNCTUATION,
  TEXT_LEADING_TRIM,
  TEXT_MAX_LINES,
  TEXT_TRUNCATION,
  TEXT_VERTICAL_ALIGN,
  TRANSFORM_FLIP_HORIZONTAL,
  TRANSFORM_HEIGHT,
  TRANSFORM_ROTATION,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
  componentPrefixOf,
} from './keys';
import type {
  ArrowheadComponent,
  ChildrenComponent,
  ComponentPropertiesComponent,
  ComponentPropertyDefsComponent,
  ComponentPropertyRefsComponent,
  ExportSettingsComponent,
  ConstraintsComponent,
  LayoutGridComponent,
  ImageComponent,
  PathComponent,
  PointsComponent,
  TextComponent,
  ValueSourcesComponent,
  VariableModeOverridesComponent,
} from '../nodes/types';
import type { RadialShapeComponent } from '../nodes/components/RadialShape';
import { compareIndices, indexAfter, indexBetween, sortedArrayEntriesBySysIndex } from '../crdt/FractionalIndex';
import { IS_DEV } from '../utils/env';
import { decodeCanonicalConstraints } from './constraintsSchema';
import { decodeCanonicalRadialShape } from './radialShapeSchema';
import { decodeStrokeWeight } from './strokeWeightSchema';
import { assertNever } from '../utils/assert';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import { getOrCreateSet } from '../utils/collection';
import { safeCall, safeEmit } from '../crdt/observerDispatch';

export type NodeListener = (node: BaseNode | undefined) => void;
export type ChildrenListener = (childIds: readonly string[]) => void;
export type StructureListener = (change: { added: string[]; removed: string[] }) => void;
export type AllListener = (dirtyIds: ReadonlySet<string>) => void;

const COLLECTION_KEYS: Record<CollectionKey, string> = {
  fills: FILLS,
  strokes: STROKES,
  effects: EFFECTS,
};

export class SceneGraph {
  private readonly ydoc: Y.Doc;
  private readonly yNodes: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;

  private readonly shadow = new Map<string, BaseNode>();
  private readonly byParent = new Map<string | null, Set<string>>();
  private readonly removedShadows = new Map<string, BaseNode>();

  private readonly nodeListeners = new Map<string, Set<NodeListener>>();
  private readonly childrenListeners = new Map<string | null, Set<ChildrenListener>>();
  private readonly structureListeners = new Set<StructureListener>();
  private readonly allListeners = new Set<AllListener>();

  /**
   * Ids touched during the CURRENT observer batch. Reset in
   * `handleObserver.finally`. Consumed by the batch's own `fanOut` step
   * (`subscribeAll` callbacks receive a snapshot of this set).
   */
  private changedNodeIds = new Set<string>();
  /**
   * Ids accumulated across observer batches since the last
   * `getRecentChangedNodeIds()` call. Polling consumers (e.g. the renderer's
   * `DirtyTracker`, which runs on the next rAF tick) drain this set —
   * it survives the observer's `finally` clear of `changedNodeIds`.
   */
  private pendingChangedNodeIds = new Set<string>();
  /**
   * Per-node set of component keys touched (via incremental component edits)
   * across observer batches since the last `getRecentTouchedComponents()`
   * call — the precise companion to `pendingChangedNodeIds`. Populated ONLY
   * for the `'touched'` op (incremental component edits); structural ops
   * (`'added'` / `'recreated'` / `'removed'`) are deliberately ABSENT here so
   * a polling consumer reads "id in changed-ids but absent from touched-map"
   * as "full update".
   *
   * Lockstep invariant: this map must never leak stale entries past a drain
   * of `pendingChangedNodeIds`. Guaranteed two ways — `getRecentTouchedComponents`
   * swaps its own map empty, AND `getRecentChangedNodeIds` ALSO clears this
   * map. The second guarantee matters because a consumer's page-switch
   * stale-discard path drains ids only (renderer's `DirtyTracker`); clearing
   * here keeps the two accumulators consistent regardless of which getter the
   * consumer calls.
   */
  private pendingTouchedComponents = new Map<string, Set<keyof NodeComponents>>();
  private versionCounter = 0;
  private structuralCounter = 0;
  private isNotifying = false;
  private destroyed = false;
  private allNodesCache: ReadonlyMap<string, BaseNode> | null = null;
  private readonly sortedChildrenCache = new Map<string | null, readonly string[]>();
  /** Depth counter for addNode/moveNode calls that entered while a Yjs
   *  transaction was already active (i.e. nested inside a `batchUpdate`,
   *  `atomic`, or any other outer transact). When > 0, the shadow
   *  index may be stale relative to prior writes in the same batch, so
   *  `computeIndexAt` must scan live `yNodes` instead. Cleared by the same
   *  helper that increments it (`runNested`). */
  private nestedTxDepth = 0;

  /** Per-OUTER-TRANSACTION sibling cache for `computeIndexAt`'s nested path.
   *  Keyed by the live Yjs transaction's identity (`ydoc._transaction`): the
   *  first nested `computeIndexAt` in a batch seeds a parent's entry with ONE
   *  O(all nodes) scan, and the mutators that change `sys:parentId`/`sys:index`
   *  during the batch (`addNode`, `moveNode`, `removeNode`, `removeNodeOnly`,
   *  `reorderChildren`) keep it in lockstep incrementally. Without this, every
   *  nested `addNode` re-scanned and re-sorted ALL of `yNodes` — O(n²·log n)
   *  for a batched bulk insert (a 10k append took >30s; the flat-100k bench
   *  scene never finished). A new outer transaction invalidates by identity. */
  private batchSiblingsTx: unknown = null;
  private batchSiblingsCache = new Map<string | null, { id: string; sysIndex: string }[]>();

  private hooks?: NodeLifecycleHooks;
  private readonly observerCallback: (events: Y.YEvent<Y.AbstractType<unknown>>[]) => void;

  constructor(ydoc: Y.Doc, yNodes: Y.Map<Y.Map<unknown>>, origin: unknown) {
    this.ydoc = ydoc;
    this.yNodes = yNodes;
    this.origin = origin;
    this.byParent.set(null, new Set());

    for (const [id, yNode] of this.yNodes) {
      const node = rebuildShadow(yNode);
      if (!node) continue;
      this.shadow.set(id, node);
      this.indexAdd(id, node.parentId ?? null);
    }

    // Stored as a bound field so `destroy()` can detach it via unobserveDeep.
    this.observerCallback = (events) => this.handleObserver(events);
    this.yNodes.observeDeep(this.observerCallback);
  }

  /** Detach the Yjs observer and clear all listeners, shadows, and caches.
   *  Call when the owning page is removed so the SceneGraph can be GC'd. */
  destroy(): void {
    this.destroyed = true;
    this.yNodes.unobserveDeep(this.observerCallback);
    this.nodeListeners.clear();
    this.childrenListeners.clear();
    this.structureListeners.clear();
    this.allListeners.clear();
    this.shadow.clear();
    this.byParent.clear();
    this.removedShadows.clear();
    this.sortedChildrenCache.clear();
    this.allNodesCache = null;
    this.hooks = undefined;
  }

  // --- Lifecycle hooks ---

  setHooks(hooks: NodeLifecycleHooks): void {
    this.hooks = hooks;
  }

  // --- Reads ---

  getNode(id: string): BaseNode | undefined {
    return this.shadow.get(id);
  }

  getAllNodes(): ReadonlyMap<string, BaseNode> {
    if (!this.allNodesCache) {
      this.allNodesCache = new Map(this.shadow);
    }
    return this.allNodesCache;
  }

  getRootIds(): readonly string[] {
    return this.getChildIds(null);
  }

  /** Reference-stable id array; cached until structural change. Use for React `useSyncExternalStore`. */
  getChildIds(parentId: string | null): readonly string[] {
    return this.sortedChildIdsOf(parentId);
  }

  /**
   * LIVE child ids of `parentId`, correct even when called mid-write-batch.
   *
   * Outside a Yjs transaction the shadow `byParent` index is authoritative, so
   * we delegate to the cached {@link getChildIds}. INSIDE an outer transaction
   * (a coalescing `doc.atomic` / `batchUpdate`) the shadow hasn't rebuilt yet —
   * a just-moved/removed child would still appear under its old parent — so we
   * scan the authoritative parent-link state in `yNodes` directly. Order is not
   * guaranteed (callers that need it use `getChildIds`); this exists for
   * membership/emptiness questions that must reflect same-batch mutations, e.g.
   * `pruneEmptyAncestors` deciding whether a container was just emptied.
   */
  getChildIdsLive(parentId: string | null): readonly string[] {
    if (this.ydoc._transaction == null) return this.getChildIds(parentId);
    const out: string[] = [];
    for (const [id, yNode] of this.yNodes) {
      if (((yNode.get(SYS_PARENT_ID) as string | null) ?? null) === parentId) out.push(id);
    }
    return out;
  }

  /** Sorted (id, fractional index) pairs for the children of `parentId`. */
  getChildEntries(parentId: string | null): readonly { readonly id: string; readonly index: string }[] {
    const ids = this.sortedChildIdsOf(parentId);
    return ids.map((id) => ({
      id,
      index: (this.yNodes.get(id)?.get(SYS_INDEX) as string | undefined) ?? '',
    }));
  }

  getChildren(parentId: string): BaseNode[] {
    return this.sortedChildIdsOf(parentId)
      .map((id) => this.shadow.get(id))
      .filter((n): n is BaseNode => !!n);
  }

  getParent(id: string): BaseNode | null {
    const node = this.shadow.get(id);
    if (!node?.parentId) return null;
    return this.shadow.get(node.parentId) ?? null;
  }

  /** Nearest-first chain of parents up to the root. */
  getAncestors(id: string): BaseNode[] {
    const ancestors: BaseNode[] = [];
    let current = this.shadow.get(id);
    while (current?.parentId) {
      const parent = this.shadow.get(current.parentId);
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
      const children = this.sortedChildIdsOf(nodeId);
      for (const childId of children) {
        const child = this.shadow.get(childId);
        if (!child) continue;
        out.push(child);
        walk(childId);
      }
    };
    walk(id);
    return out;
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
   * Side effect: also clears the touched-components accumulator (see
   * `getRecentTouchedComponents`).
   */
  getRecentChangedNodeIds(): ReadonlySet<string> {
    const out = this.pendingChangedNodeIds;
    this.pendingChangedNodeIds = new Set();
    // Lockstep: clear the touched accumulator alongside the id accumulator so
    // a consumer that drains ids only (e.g. the renderer's page-switch
    // stale-discard) can't leak stale touched keys into the next poll.
    if (this.pendingTouchedComponents.size > 0) {
      this.pendingTouchedComponents = new Map();
    }
    return out;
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
  getRecentTouchedComponents(): ReadonlyMap<string, ReadonlySet<keyof NodeComponents>> {
    const out = this.pendingTouchedComponents;
    this.pendingTouchedComponents = new Map();
    return out;
  }

  // --- Writes ---

  batchUpdate(fn: () => void): void {
    this.assertNotNotifying('batchUpdate');
    transact(this.ydoc, this.origin, fn);
  }

  addNode(node: BaseNode, parentId?: string | null, index?: number): void {
    this.assertNotNotifying('addNode');
    if (this.yNodes.has(node.id)) {
      if (IS_DEV) throw new Error(`SceneGraph.addNode: node id "${node.id}" already exists`);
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
    this.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        const yNode = this.buildYMapShell(node, parentId ?? null, index);
        this.yNodes.set(node.id, yNode); // attach before nested-Y-type writes
        this.populateNestedYTypes(yNode, node);
        this.batchSiblingsRecord(parentId ?? null, node.id, yNode.get(SYS_INDEX) as string);
      });
    });
  }

  removeNode(id: string): void {
    this.assertNotNotifying('removeNode');
    transact(this.ydoc, this.origin, () => {
      const victims = this.collectDescendants(id);
      victims.push(id);
      for (const vid of victims) {
        const yNode = this.yNodes.get(vid);
        if (!yNode) continue;
        this.batchSiblingsDrop((yNode.get(SYS_PARENT_ID) as string | null) ?? null, vid);
        this.yNodes.delete(vid);
      }
    });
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
      this.batchSiblingsDrop((yNode.get(SYS_PARENT_ID) as string | null) ?? null, id);
      this.yNodes.delete(id);
    });
  }

  moveNode(id: string, newParentId: string | null, index?: number): void {
    this.assertNotNotifying('moveNode');
    this.runNested(() => {
      transact(this.ydoc, this.origin, () => {
        const yNode = this.yNodes.get(id);
        if (!yNode) return;
        const oldParentId = (yNode.get(SYS_PARENT_ID) as string | null) ?? null;
        const sysIndex = this.computeIndexAt(newParentId, index);
        yNode.set(SYS_PARENT_ID, newParentId);
        yNode.set(SYS_INDEX, sysIndex);
        // Batch sibling cache: the node leaves its old slot and lands at the
        // new index — AFTER computeIndexAt, so a same-parent reposition sees
        // the same sibling set the live-scan path saw (self included).
        this.batchSiblingsDrop(oldParentId, id);
        this.batchSiblingsDrop(newParentId, id);
        this.batchSiblingsRecord(newParentId, id, sysIndex);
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
      if (this.batchSiblingsLive()) this.batchSiblingsCache.delete(parentId);
      let prev: string | null = null;
      for (const id of newOrder) {
        const yNode = this.yNodes.get(id);
        if (!yNode) continue;
        if (yNode.get(SYS_PARENT_ID) !== parentId) continue; // validate parent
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

  updateNode(id: string, partial: Partial<Pick<BaseNode, 'name' | 'type'>>): void {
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
  ): void {
    this.assertNotNotifying('updateComponent');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(id);
      if (!yNode) return;
      writeComponentPartial(yNode, key, partial);
    });
  }

  removeComponent(id: string, key: OptionalComponentKey): void {
    this.assertNotNotifying('removeComponent');
    if (IS_DEV && key === 'children') {
      const kids = this.byParent.get(id);
      if (kids && kids.size > 0) {
        throw new Error(
          `SceneGraph.removeComponent('${id}', 'children'): parent still has ${kids.size} child(ren); move or remove them first.`,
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
      const values = yNode?.get(COMPONENT_PROPERTIES) as Y.Map<string | boolean> | undefined;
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
      const ym = this.getCollectionItemAt(nodeId, collection, index);
      if (!ym) return;
      for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
        if (v === undefined) continue;
        if (!shallowEqual(ym.get(k), v)) ym.set(k, deepClone(v) as unknown);
      }
    });
  }

  replaceCollectionItems<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    items: readonly CollectionItem<K>[],
  ): void {
    this.assertNotNotifying('replaceCollectionItems');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(nodeId);
      if (!yNode) return;
      writeArrayCollection(yNode, COLLECTION_KEYS[collection], items);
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
      const ym = this.getCollectionItemAt(nodeId, collection, index);
      if (!ym || !ym.has(field)) return;
      ym.delete(field);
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
    const yNode = this.yNodes.get(nodeId);
    if (!yNode) return -1;
    const arr = yNode.get(COLLECTION_KEYS[collection]) as Y.Array<Y.Map<unknown>> | undefined;
    if (!arr) return -1;
    const sorted = sortedArrayEntriesBySysIndex(arr);
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i]![1].get('referenceId') === itemKey) return i;
    }
    return -1;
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
    const ym = this.getCollectionItemAt(nodeId, collection, index);
    if (!ym) return undefined;
    const raw = ym.toJSON() as Record<string, unknown>;
    delete raw[SYS_INDEX];
    // Fail-closed weight decode, mirroring `readStrokes` in shadow.ts — the ONE
    // canonical `decodeStrokeWeight` gate, so this live read and the shadow
    // rebuild normalize a stroke identically.
    if (collection === 'strokes') raw.weight = decodeStrokeWeight(raw.weight);
    return raw as unknown as CollectionItem<K>;
  }

  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void {
    this.assertNotNotifying('insertCollectionItem');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(nodeId);
      if (!yNode) return;
      const yKey = COLLECTION_KEYS[collection];
      let arr = yNode.get(yKey) as Y.Array<Y.Map<unknown>> | undefined;
      if (!arr) {
        arr = new Y.Array<Y.Map<unknown>>();
        yNode.set(yKey, arr);
      }
      const sorted = sortedArrayEntriesBySysIndex(arr);
      const insertAt = index === undefined ? sorted.length : Math.max(0, Math.min(index, sorted.length));
      const prev = insertAt > 0 ? (sorted[insertAt - 1]![1].get(SYS_INDEX) as string | undefined) : null;
      const next = insertAt < sorted.length ? (sorted[insertAt]![1].get(SYS_INDEX) as string | undefined) : null;
      const sysIndex = indexBetween(prev ?? null, next ?? null);
      const ym = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(item as unknown as Record<string, unknown>)) ym.set(k, deepClone(v));
      ym.set(SYS_INDEX, sysIndex);
      arr.push([ym]);
    });
  }

  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    index: number,
  ): void {
    this.assertNotNotifying('removeCollectionItem');
    transact(this.ydoc, this.origin, () => {
      const yNode = this.yNodes.get(nodeId);
      if (!yNode) return;
      const yKey = COLLECTION_KEYS[collection];
      const arr = yNode.get(yKey) as Y.Array<Y.Map<unknown>> | undefined;
      if (!arr) return;
      const sorted = sortedArrayEntriesBySysIndex(arr);
      if (index < 0 || index >= sorted.length) return;
      const target = sorted[index]![1];
      // `sortedEntriesBySysIndex` returns raw Y.Array positions as the key;
      // use that to delete the matching entry directly.
      const rawIdx = sorted[index]![0];
      arr.delete(rawIdx, 1);
      void target;
    });
  }

  private getCollectionItemAt(
    nodeId: string,
    collection: CollectionKey,
    index: number,
  ): Y.Map<unknown> | undefined {
    const yNode = this.yNodes.get(nodeId);
    if (!yNode) return undefined;
    const arr = yNode.get(COLLECTION_KEYS[collection]) as Y.Array<Y.Map<unknown>> | undefined;
    if (!arr) return undefined;
    const sorted = sortedArrayEntriesBySysIndex(arr);
    return sorted[index]?.[1];
  }

  // --- Subscriptions ---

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

  subscribeAll(cb: AllListener): () => void {
    this.allListeners.add(cb);
    return () => this.allListeners.delete(cb);
  }

  // --- Internals ---

  private sortedChildIdsOf(parentId: string | null): readonly string[] {
    const cached = this.sortedChildrenCache.get(parentId);
    if (cached) return cached;
    const set = this.byParent.get(parentId);
    if (!set || set.size === 0) {
      const empty: readonly string[] = [];
      this.sortedChildrenCache.set(parentId, empty);
      return empty;
    }
    // Pre-extract `[id, sys:index]` tuples so the comparator doesn't
    // re-read from Y.Map on every pair — O(N) reads instead of O(N log N).
    const entries: Array<readonly [string, string | undefined]> = [];
    for (const id of set) {
      entries.push([id, this.yNodes.get(id)?.get(SYS_INDEX) as string | undefined]);
    }
    entries.sort((a, b) => {
      const cmp = compareIndices(a[1], b[1]);
      if (cmp !== 0) return cmp;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    const sorted = entries.map(([id]) => id);
    this.sortedChildrenCache.set(parentId, sorted);
    return sorted;
  }

  private indexAdd(nodeId: string, parentId: string | null): void {
    getOrCreateSet(this.byParent, parentId).add(nodeId);
  }

  private indexRemove(nodeId: string, parentId: string | null): void {
    const set = this.byParent.get(parentId);
    if (!set) return;
    set.delete(nodeId);
    // Keep the root (null) set allocated — it's re-used on every new root
    // node; drop empty per-parent sets to avoid unbounded Map growth.
    if (set.size === 0 && parentId !== null) this.byParent.delete(parentId);
  }

  private indexMove(nodeId: string, from: string | null, to: string | null): void {
    this.indexRemove(nodeId, from);
    this.indexAdd(nodeId, to);
  }

  private collectDescendants(id: string): string[] {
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

  /**
   * Run `fn` after checking whether a Yjs transaction was already active —
   * if so, increment `nestedTxDepth` for its duration so `computeIndexAt`
   * knows to bypass the shadow (which won't rebuild until the outer
   * transact commits). For lone ops (`_transaction` was null at entry),
   * `fn` runs without touching the depth and shadow reads stay on the
   * fast path.
   */
  private runNested(fn: () => void): void {
    const nested = this.ydoc._transaction != null;
    if (nested) this.nestedTxDepth++;
    try {
      fn();
    } finally {
      if (nested) this.nestedTxDepth--;
    }
  }

  private computeIndexAt(parentId: string | null, index: number | undefined): string {
    // Fast path: outside any outer transaction the shadow reflects the
    // pre-op state, which is exactly the input we want for one append.
    // Slow path: nested inside a `batchUpdate` / external `doc.atomic`
    // the shadow misses prior writes in the same batch — scan `yNodes`
    // directly so consecutive moves to the same parent don't collide on
    // `sys:index` (the canonical case: `wrapInContainer` moving N pre-
    // sorted ids into a freshly added wrapper).
    if (this.nestedTxDepth === 0) {
      const siblings = this.sortedChildIdsOf(parentId);
      if (siblings.length === 0 || index === undefined || index >= siblings.length) {
        const lastId = siblings[siblings.length - 1];
        const last = lastId ? (this.yNodes.get(lastId)?.get(SYS_INDEX) as string | undefined) : undefined;
        return indexAfter(last ?? null);
      }
      const prevId = siblings[index - 1];
      const nextId = siblings[index];
      const prev = prevId ? (this.yNodes.get(prevId)?.get(SYS_INDEX) as string | undefined) : undefined;
      const next = nextId ? (this.yNodes.get(nextId)?.get(SYS_INDEX) as string | undefined) : undefined;
      return indexBetween(prev ?? null, next ?? null);
    }

    const siblings = this.batchSiblingsOf(parentId);

    if (siblings.length === 0 || index === undefined || index >= siblings.length) {
      const last = siblings[siblings.length - 1]?.sysIndex;
      return indexAfter(last ?? null);
    }
    const prev = siblings[index - 1]?.sysIndex;
    const next = siblings[index]?.sysIndex;
    return indexBetween(prev ?? null, next ?? null);
  }

  /** The live sibling list of `parentId` DURING the current outer transaction,
   *  sorted by `sys:index` — seeded with one full `yNodes` scan on first use
   *  per (transaction, parent), then maintained incrementally by the sys-index
   *  mutators (see `batchSiblingsTx`). Equivalent to the old per-call scan of
   *  live `yNodes`, minus the quadratic re-scan-and-sort per insert. */
  private batchSiblingsOf(parentId: string | null): { id: string; sysIndex: string }[] {
    if (this.batchSiblingsTx !== this.ydoc._transaction) {
      this.batchSiblingsTx = this.ydoc._transaction;
      this.batchSiblingsCache = new Map();
    }
    let list = this.batchSiblingsCache.get(parentId);
    if (!list) {
      list = [];
      for (const [id, yNode] of this.yNodes) {
        if (yNode.get(SYS_PARENT_ID) === parentId) {
          list.push({ id, sysIndex: yNode.get(SYS_INDEX) as string });
        }
      }
      list.sort((a, b) => (a.sysIndex < b.sysIndex ? -1 : a.sysIndex > b.sysIndex ? 1 : 0));
      this.batchSiblingsCache.set(parentId, list);
    }
    return list;
  }

  /** True when the batch sibling cache belongs to the CURRENT transaction —
   *  the mutator hooks below only maintain a live cache; with no cache (or a
   *  stale one from a previous batch) they no-op and the next
   *  `batchSiblingsOf` re-seeds from live `yNodes`. */
  private batchSiblingsLive(): boolean {
    return this.batchSiblingsTx === this.ydoc._transaction && this.ydoc._transaction != null;
  }

  /** Record `id`'s freshly-written `sys:index` under `parentId` in the batch
   *  sibling cache (sorted insert; appends — the bulk-import case — hit the
   *  O(1) push fast path). No-op when the cache isn't live or the parent
   *  hasn't been seeded (the next seed scan will see the live write). */
  private batchSiblingsRecord(parentId: string | null, id: string, sysIndex: string): void {
    if (!this.batchSiblingsLive()) return;
    const list = this.batchSiblingsCache.get(parentId);
    if (!list) return;
    if (list.length === 0 || list[list.length - 1]!.sysIndex < sysIndex) {
      list.push({ id, sysIndex });
      return;
    }
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.sysIndex < sysIndex) lo = mid + 1;
      else hi = mid;
    }
    list.splice(lo, 0, { id, sysIndex });
  }

  /** Drop `id` from `parentId`'s batch sibling cache entry (a removal or the
   *  source side of a move). No-op when the cache isn't live/seeded. */
  private batchSiblingsDrop(parentId: string | null, id: string): void {
    if (!this.batchSiblingsLive()) return;
    const list = this.batchSiblingsCache.get(parentId);
    if (!list) return;
    const at = list.findIndex((e) => e.id === id);
    if (at >= 0) list.splice(at, 1);
  }

  /**
   * Phase 1: build the Y.Map shell with all primitive fields.
   * Does NOT call any diff-style read-before-write helpers — those require
   * the yNode to be attached to a Y.Doc first to avoid Yjs "Invalid access"
   * warnings. Returns the detached Y.Map ready to be inserted into yNodes.
   */
  private buildYMapShell(
    node: BaseNode,
    parentId: string | null,
    index: number | undefined,
  ): Y.Map<unknown> {
    const yNode = new Y.Map<unknown>();
    yNode.set(SYS_ID, node.id);
    yNode.set(SYS_TYPE, node.type);
    yNode.set(SYS_NAME, node.name);
    yNode.set(SYS_PARENT_ID, parentId);
    yNode.set(SYS_INDEX, this.computeIndexAt(parentId, index));
    yNode.set(SYS_VERSION, 1);
    writeTransform(yNode, node.components.transform);
    writeAppearance(yNode, node.components.appearance);
    if (node.components.cornerRadius) {
      yNode.set(CORNER_RADIUS, node.components.cornerRadius.cornerRadius);
    }
    if (node.components.cornerSmoothing) {
      yNode.set(CORNER_SMOOTHING, node.components.cornerSmoothing.cornerSmoothing);
    }
    if (node.components.children) {
      yNode.set(CHILDREN_CLIP, node.components.children.clipContent ?? false);
      if (node.components.children.layout) {
        yNode.set(CHILDREN_LAYOUT, deepClone(node.components.children.layout));
      }
    }
    if (node.components.layoutChild) {
      yNode.set(LAYOUT_CHILD, deepClone(node.components.layoutChild));
    }
    if (node.components.constraints) {
      yNode.set(CONSTRAINTS_PRESENT, true);
      yNode.set(CONSTRAINTS_HORIZONTAL, node.components.constraints.horizontal);
      yNode.set(CONSTRAINTS_VERTICAL, node.components.constraints.vertical);
    }
    if (node.components.layoutGrids) {
      writeInitialKeyedRows(
        yNode,
        LAYOUT_GRIDS_PRESENT,
        LAYOUT_GRID_ROW_PREFIX,
        node.components.layoutGrids.grids,
      );
    }
    if (node.components.image) writeImage(yNode, node.components.image);
    if (node.components.points) yNode.set(POINTS, deepClone(node.components.points.points));
    if (node.components.arrowheads) writeArrowheads(yNode, node.components.arrowheads);
    if (node.components.path) yNode.set(PATH, deepClone(node.components.path));
    if (node.components.radialShape) {
      yNode.set(RADIAL_SHAPE_POINT_COUNT, node.components.radialShape.pointCount);
      if (node.components.radialShape.innerRatio !== undefined) {
        yNode.set(RADIAL_SHAPE_INNER_RATIO, node.components.radialShape.innerRatio);
      }
    }
    if (node.components.exportSettings) {
      writeInitialKeyedRows(
        yNode,
        EXPORT_SETTINGS_PRESENT,
        EXPORT_SETTING_ROW_PREFIX,
        node.components.exportSettings.settings,
      );
    }
    if (node.components.component?.isComponent) yNode.set(COMPONENT_IS_COMPONENT, true);
    if (node.components.componentSet) {
      yNode.set(COMPONENT_SET_DEFAULT_VARIANT_ID, node.components.componentSet.defaultVariantId);
    }
    if (node.components.instance) {
      yNode.set(INSTANCE_MAIN_COMPONENT_ID, node.components.instance.mainComponentId);
      yNode.set(INSTANCE_ACTIVE_VARIANT_ID, node.components.instance.activeVariantId);
    }
    if (node.components.componentPropertyRefs) {
      writeComponentPropertyRefs(yNode, node.components.componentPropertyRefs);
    }
    // writeArrayCollection pushes into a fresh Y.Array without reading — safe
    // to call on a detached yNode, but kept here with the other collection
    // writers for consistency.
    if (node.components.fills) writeArrayCollection(yNode, FILLS, node.components.fills.fills);
    if (node.components.strokes) writeArrayCollection(yNode, STROKES, node.components.strokes.strokes);
    if (node.components.effects) writeArrayCollection(yNode, EFFECTS, node.components.effects.effects);
    return yNode;
  }

  /**
   * Phase 2: write nested Y types that use diff-style read-before-write logic.
   * Must be called AFTER yNode has been attached via `yNodes.set(id, yNode)`
   * so that the nested Y.XmlFragment / Y.Map types are integrated into the
   * document before any read (toArray / keys / get) occurs.
   */
  private populateNestedYTypes(yNode: Y.Map<unknown>, node: BaseNode): void {
    if (node.components.text) writeText(yNode, node.components.text);
    if (node.components.valueSources) writeValueSources(yNode, node.components.valueSources);
    if (node.components.variableModeOverrides) writeModeOverrides(yNode, node.components.variableModeOverrides);
    if (node.components.componentPropertyDefs) {
      writeComponentPropertyDefs(yNode, node.components.componentPropertyDefs);
    }
    if (node.components.componentProperties) writeComponentProperties(yNode, node.components.componentProperties);
  }

  private assertNotNotifying(method: string): void {
    if (IS_DEV && this.isNotifying) {
      throw new Error(
        `SceneGraph.${method}() called from inside an observer/hook. ` +
          `Hooks must not synchronously mutate the graph. Defer via queueMicrotask().`,
      );
    }
  }

  // --- Observer pipeline (§4.5) ---

  private handleObserver(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    // A hook or subscriber in the current batch may have called `destroy()`;
    // Yjs can still deliver queued nested events for the same batch. Bail out
    // so we don't operate on cleared shadow/listener state.
    if (this.destroyed) return;
    const batch = this.scanEvents(events);
    if (batch.empty) return;

    this.isNotifying = true;
    try {
      this.applyShadowChanges(batch);
      this.invalidateCaches(batch);
      this.fireHooks(batch);
      this.fanOut(batch);
    } finally {
      // Auto-clear changedNodeIds so the set doesn't grow across batches.
      // Consumers that need it read it inside their subscribeAll callback.
      this.changedNodeIds = new Set();
      this.removedShadows.clear();
      this.isNotifying = false;
    }
  }

  /**
   * Classify raw Yjs events into a unified `ObserverBatch`. Each node key that
   * appeared in the top-map changes gets a single `NodeOp`:
   *   - 'added'     — add on top-map
   *   - 'removed'   — delete on top-map
   *   - 'recreated' — Yjs `update` action (delete+set same key in one txn)
   *   - 'touched'   — nested event only, no top-map entry
   */
  private scanEvents(events: Y.YEvent<Y.AbstractType<unknown>>[]): ObserverBatch {
    // Sort so the top-map classification runs before nested touches (required
    // to distinguish 'recreated' from 'touched'). Skip the allocation when
    // there's only one event (common on single-key writes).
    const sorted = events.length > 1
      ? [...events].sort((a, b) => a.path.length - b.path.length)
      : events;
    const nodeOps = new Map<string, NodeOp>();
    const touched = new Map<string, Set<keyof NodeComponents>>();
    const parentChanges = new Set<string>();
    const parentsWithReorder = new Set<string | null>();
    const parentsAffected = new Set<string | null>();

    for (const event of sorted) {
      if (event.target === this.yNodes) {
        for (const [key, change] of event.changes.keys) {
          if (change.action === 'add') {
            nodeOps.set(key, 'added');
            // New parent: read from the freshly-set yNode (shadow isn't
            // populated yet — that happens in Phase 1).
            const yNode = this.yNodes.get(key);
            parentsAffected.add((yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null);
          } else if (change.action === 'update') {
            // Y.Map reports delete+set of the same key in one txn as `update`.
            nodeOps.set(key, 'recreated');
            // Old parent: pre-batch shadow still holds it.
            parentsAffected.add(this.shadow.get(key)?.parentId ?? null);
            // New parent: freshly-set yNode.
            const yNode = this.yNodes.get(key);
            parentsAffected.add((yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null);
          } else if (change.action === 'delete') {
            nodeOps.set(key, 'removed');
            parentsAffected.add(this.shadow.get(key)?.parentId ?? null);
          }
        }
        continue;
      }

      const nodeId = String(event.path[0]);
      const op = nodeOps.get(nodeId);
      // Pure removal — nested events are meaningless once the node is gone.
      // Recreation keeps them: the fresh Y.Map's nested events carry component
      // data the top-level `rebuildShadow(yNode)` already captures, but we
      // still want to collect touched prefixes/parent-ordering hints.
      if (op === 'removed') continue;

      const prefixes = touched.get(nodeId) ?? new Set<keyof NodeComponents>();
      for (const key of event.changes.keys.keys()) {
        if (key === SYS_PARENT_ID || key === SYS_INDEX) {
          parentChanges.add(nodeId);
          // Old parent: pre-batch shadow. New parent: freshly-written yNode.
          const oldParent = this.shadow.get(nodeId)?.parentId ?? null;
          parentsAffected.add(oldParent);
          const yNode = this.yNodes.get(nodeId);
          parentsAffected.add((yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null);
        }
        if (key === SYS_INDEX) {
          // Track the parent whose child ordering is affected. The shadow
          // still holds the pre-batch parentId (rebuild runs below), which
          // is exactly the parent whose sorted-children list is stale.
          parentsWithReorder.add(this.shadow.get(nodeId)?.parentId ?? null);
        }
        const p = componentPrefixOf(key);
        if (p) prefixes.add(p);
      }
      if (event.path.length >= 2) {
        const p = componentPrefixOf(String(event.path[1]));
        if (p) prefixes.add(p);
      }
      touched.set(nodeId, prefixes);
      // If the node had no top-map classification yet, it's a pure touch.
      if (!op) nodeOps.set(nodeId, 'touched');
    }

    return {
      nodeOps,
      touched,
      parentChanges,
      parentsWithReorder,
      parentsAffected,
      empty: nodeOps.size === 0 && touched.size === 0,
    };
  }

  /** Phase 1 — rebuild shadow cache + byParent index per NodeOp. */
  private applyShadowChanges(batch: ObserverBatch): void {
    for (const [id, op] of batch.nodeOps) {
      switch (op) {
        case 'removed': {
          const prev = this.shadow.get(id);
          if (prev) {
            this.removedShadows.set(id, prev);
            this.indexRemove(id, prev.parentId ?? null);
          }
          this.shadow.delete(id);
          this.changedNodeIds.add(id);
          this.pendingChangedNodeIds.add(id);
          break;
        }
        case 'recreated': {
          const prev = this.shadow.get(id);
          if (prev) {
            this.removedShadows.set(id, prev);
            this.indexRemove(id, prev.parentId ?? null);
          }
          this.shadow.delete(id);
          const yNode = this.yNodes.get(id);
          if (!yNode) {
            this.changedNodeIds.add(id);
            this.pendingChangedNodeIds.add(id);
            break;
          }
          const node = rebuildShadow(yNode);
          if (!node) {
            this.changedNodeIds.add(id);
            this.pendingChangedNodeIds.add(id);
            break;
          }
          this.shadow.set(id, node);
          this.indexAdd(id, node.parentId ?? null);
          this.changedNodeIds.add(id);
          this.pendingChangedNodeIds.add(id);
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
          this.indexAdd(id, node.parentId ?? null);
          this.changedNodeIds.add(id);
          this.pendingChangedNodeIds.add(id);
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
          this.shadow.set(id, next);
          if (prev && prev.parentId !== next.parentId) {
            this.indexMove(id, prev.parentId ?? null, next.parentId ?? null);
          }
          this.changedNodeIds.add(id);
          this.pendingChangedNodeIds.add(id);
          // Accumulate WHICH components changed for the polling consumer.
          // Union across batches (don't overwrite) — multiple observer
          // batches can fire between two `getRecentTouchedComponents()`
          // drains. Only the `'touched'` op populates this; structural ops
          // stay absent (= full update signal).
          if (prefixes && prefixes.size > 0) {
            const acc = getOrCreateSet(this.pendingTouchedComponents, id);
            for (const p of prefixes) acc.add(p);
          }
          break;
        }
        default:
          assertNever(op);
      }
    }

  }

  /** Phase 1b — bump counters, drop stale caches. parentsAffected is computed
   *  up front in `scanEvents` (phase purity: scan computes, apply applies). */
  private invalidateCaches(batch: ObserverBatch): void {
    this.versionCounter++;
    let structural = 0;
    for (const op of batch.nodeOps.values()) {
      if (op === 'added' || op === 'removed' || op === 'recreated') structural++;
    }
    if (structural > 0 || batch.parentChanges.size) {
      this.structuralCounter++;
    }

    // Invalidate cached views before fan-out.
    this.allNodesCache = null;
    for (const pid of batch.parentsAffected) this.sortedChildrenCache.delete(pid);
    for (const pid of batch.parentsWithReorder) this.sortedChildrenCache.delete(pid);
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
          safeCall(`[SceneGraph] onNodeAdded hook failed for ${id}`, () => hooks.onNodeAdded?.(n));
        }
      }
    }
    for (const [id, prefixes] of batch.touched) {
      // Recreated/added nodes get a full rebuild via onNodeAdded above; skip
      // component callbacks for them (the fresh node is fully new to subscribers).
      const op = batch.nodeOps.get(id);
      if (op === 'recreated' || op === 'added') continue;
      for (const p of prefixes) {
        safeCall(`[SceneGraph] onComponentChanged hook failed for ${id}.${p}`, () =>
          hooks.onComponentChanged?.(id, p),
        );
      }
    }
  }

  /** Phase 3 — fan out to subscribers. */
  private fanOut(batch: ObserverBatch): void {
    const dirty = this.changedNodeIds;
    for (const id of dirty) {
      const subs = this.nodeListeners.get(id);
      if (subs) {
        const node = this.shadow.get(id);
        safeEmit(subs, node, `[SceneGraph] node subscriber failed for ${id}`);
      }
    }

    for (const pid of batch.parentsAffected) {
      const subs = this.childrenListeners.get(pid);
      if (subs) {
        const ids = this.sortedChildIdsOf(pid);
        safeEmit(subs, ids, `[SceneGraph] children subscriber failed for parent ${pid}`);
      }
    }

    const addedIds: string[] = [];
    const removedIds: string[] = [];
    for (const [id, op] of batch.nodeOps) {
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

    safeEmit(this.allListeners, dirty, '[SceneGraph] all-subscriber failed');
  }
}

type NodeOp = 'added' | 'removed' | 'recreated' | 'touched';

interface ObserverBatch {
  readonly nodeOps: Map<string, NodeOp>;
  readonly touched: Map<string, Set<keyof NodeComponents>>;
  readonly parentChanges: Set<string>;
  readonly parentsWithReorder: Set<string | null>;
  readonly parentsAffected: Set<string | null>;
  readonly empty: boolean;
}

// ---------------------------------------------------------------------------
// Y-write helpers
// ---------------------------------------------------------------------------

function writeTransform(
  yNode: Y.Map<unknown>,
  t: NodeComponents['transform'],
): void {
  const r = roundTransform(t);
  yNode.set(TRANSFORM_X, r.x);
  yNode.set(TRANSFORM_Y, r.y);
  yNode.set(TRANSFORM_WIDTH, r.width);
  yNode.set(TRANSFORM_HEIGHT, r.height);
  yNode.set(TRANSFORM_ROTATION, r.rotation);
  yNode.set(TRANSFORM_FLIP_HORIZONTAL, r.flipHorizontal ?? false);
}

function writeAppearance(
  yNode: Y.Map<unknown>,
  a: NodeComponents['appearance'],
): void {
  yNode.set(APPEARANCE_OPACITY, a.opacity);
  yNode.set(APPEARANCE_VISIBLE, a.visible);
  yNode.set(APPEARANCE_LOCKED, a.locked);
  yNode.set(APPEARANCE_BLEND_MODE, a.blendMode);
}

function writeComponentPartial<K extends keyof NodeComponents>(
  yNode: Y.Map<unknown>,
  key: K,
  partial: Partial<NonNullable<NodeComponents[K]>>,
): void {
  switch (key) {
    case 'transform':
      writeTransformPartial(yNode, partial as Partial<NodeComponents['transform']>);
      return;
    case 'appearance':
      writeAppearancePartial(yNode, partial as Partial<NodeComponents['appearance']>);
      return;
    case 'cornerRadius': {
      const p = partial as Partial<NonNullable<NodeComponents['cornerRadius']>>;
      if (p.cornerRadius !== undefined) yNode.set(CORNER_RADIUS, p.cornerRadius);
      return;
    }
    case 'cornerSmoothing': {
      const p = partial as Partial<NonNullable<NodeComponents['cornerSmoothing']>>;
      if (p.cornerSmoothing !== undefined) yNode.set(CORNER_SMOOTHING, p.cornerSmoothing);
      return;
    }
    case 'children': {
      const p = partial as Partial<ChildrenComponent>;
      if (p.clipContent !== undefined) yNode.set(CHILDREN_CLIP, p.clipContent);
      if (p.layout !== undefined) {
        if (p.layout === null) yNode.delete(CHILDREN_LAYOUT);
        else yNode.set(CHILDREN_LAYOUT, deepClone(p.layout));
      }
      return;
    }
    case 'layoutChild': {
      yNode.set(LAYOUT_CHILD, deepClone(partial));
      return;
    }
    case 'constraints': {
      writeConstraints(yNode, partial as Partial<ConstraintsComponent>);
      return;
    }
    case 'layoutGrids': {
      const p = partial as Partial<LayoutGridComponent>;
      if (p.grids !== undefined) {
        writeKeyedRows(
          yNode,
          LAYOUT_GRIDS_PRESENT,
          LAYOUT_GRID_ROW_PREFIX,
          LAYOUT_GRID_ORDER_PREFIX,
          p.grids,
        );
      }
      return;
    }
    case 'text': {
      writeTextPartial(yNode, partial as Partial<TextComponent>);
      return;
    }
    case 'image': {
      const p = partial as Partial<ImageComponent>;
      if (p.src !== undefined) yNode.set(IMAGE_SRC, p.src);
      if (p.fit !== undefined) yNode.set(IMAGE_FIT, p.fit);
      // Optional tone / crop / tile fields: keyed on PRESENCE, not value —
      // a present-but-`undefined` field CLEARS (mirrors `writeImage`'s
      // delete-when-absent), while a field ABSENT from the partial is left
      // untouched. A single-field update like `{ fit }` therefore must never
      // wipe the sibling sub-fields, yet `{ adjustments: undefined }` can unset.
      if ('adjustments' in p) {
        if (p.adjustments !== undefined) yNode.set(IMAGE_ADJUSTMENTS, deepClone(p.adjustments));
        else yNode.delete(IMAGE_ADJUSTMENTS);
      }
      if ('cropTransform' in p) {
        if (p.cropTransform !== undefined) yNode.set(IMAGE_CROP, [...p.cropTransform]);
        else yNode.delete(IMAGE_CROP);
      }
      if ('tileScale' in p) {
        if (p.tileScale !== undefined) yNode.set(IMAGE_TILE_SCALE, p.tileScale);
        else yNode.delete(IMAGE_TILE_SCALE);
      }
      return;
    }
    case 'points': {
      const p = partial as Partial<PointsComponent>;
      if (p.points !== undefined) yNode.set(POINTS, deepClone(p.points));
      return;
    }
    case 'arrowheads': {
      const p = partial as Partial<ArrowheadComponent>;
      if (p.startArrowhead !== undefined) yNode.set(ARROWHEADS_START, p.startArrowhead);
      if (p.endArrowhead !== undefined) yNode.set(ARROWHEADS_END, p.endArrowhead);
      return;
    }
    case 'path': {
      const p = partial as Partial<PathComponent>;
      // Path is stored as a single JSON blob; merge partial into current value.
      const cur = (yNode.get(PATH) as PathComponent | undefined) ?? {
        subPaths: [], fillRule: 'nonzero' as const,
      };
      yNode.set(PATH, deepClone({ ...cur, ...p }));
      return;
    }
    case 'radialShape': {
      writeRadialShape(yNode, partial as Partial<RadialShapeComponent>);
      return;
    }
    case 'exportSettings': {
      const p = partial as Partial<ExportSettingsComponent>;
      if (p.settings !== undefined) {
        writeKeyedRows(
          yNode,
          EXPORT_SETTINGS_PRESENT,
          EXPORT_SETTING_ROW_PREFIX,
          EXPORT_SETTING_ORDER_PREFIX,
          p.settings,
        );
      }
      return;
    }
    case 'component': {
      const p = partial as Partial<NonNullable<NodeComponents['component']>>;
      if (p.isComponent !== undefined) yNode.set(COMPONENT_IS_COMPONENT, p.isComponent);
      return;
    }
    case 'componentSet': {
      const p = partial as Partial<NonNullable<NodeComponents['componentSet']>>;
      if (p.defaultVariantId !== undefined) yNode.set(COMPONENT_SET_DEFAULT_VARIANT_ID, p.defaultVariantId);
      return;
    }
    case 'instance': {
      const p = partial as Partial<NonNullable<NodeComponents['instance']>>;
      if (p.mainComponentId !== undefined) yNode.set(INSTANCE_MAIN_COMPONENT_ID, p.mainComponentId);
      if (p.activeVariantId !== undefined) yNode.set(INSTANCE_ACTIVE_VARIANT_ID, p.activeVariantId);
      return;
    }
    case 'componentPropertyDefs': {
      writeComponentPropertyDefs(yNode, partial as Partial<ComponentPropertyDefsComponent>);
      return;
    }
    case 'componentPropertyRefs': {
      // Per-scalar set (like `arrowheads`) — each field is an individual key.
      writeComponentPropertyRefs(yNode, partial as Partial<ComponentPropertyRefsComponent>);
      return;
    }
    case 'componentProperties':
      writeComponentProperties(yNode, partial as Partial<ComponentPropertiesComponent>);
      return;
    case 'fills':
    case 'strokes':
    case 'effects':
      // Array collections cannot be patch-updated via generic
      // `updateComponent` — Y.Array needs individual element edits to
      // preserve CRDT semantics (concurrent peer edits must not be
      // clobbered by wipe-and-refill). Callers MUST use the dedicated
      // methods `updateCollectionItem` / `insertCollectionItem` /
      // `removeCollectionItem` instead. We log a dev-only warning here
      // so accidental calls surface loudly.
      if (IS_DEV) {
        console.warn(
          `[SceneGraph] updateComponent('${key}', ...) is a no-op. Use updateCollectionItem/insertCollectionItem/removeCollectionItem.`,
        );
      }
      return;
    case 'valueSources':
      writeValueSources(yNode, partial as Partial<ValueSourcesComponent>);
      return;
    case 'variableModeOverrides':
      writeModeOverrides(yNode, partial as Partial<VariableModeOverridesComponent>);
      return;
    default: {
      // Exhaustive via the `never` type of `key`; the custom message carries
      // the node id so production logs point at the offending write target.
      const _exhaustive: never = key;
      const nodeId = yNode.get(SYS_ID);
      throw new Error(
        `writeComponentPartial: unhandled component key '${String(_exhaustive)}' on node '${String(nodeId)}'`,
      );
    }
  }
}

function writeTransformPartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['transform']>,
): void {
  const r = roundTransform(p);
  if (r.x !== undefined) yNode.set(TRANSFORM_X, r.x);
  if (r.y !== undefined) yNode.set(TRANSFORM_Y, r.y);
  if (r.width !== undefined) yNode.set(TRANSFORM_WIDTH, r.width);
  if (r.height !== undefined) yNode.set(TRANSFORM_HEIGHT, r.height);
  if (r.rotation !== undefined) yNode.set(TRANSFORM_ROTATION, r.rotation);
  if (r.flipHorizontal !== undefined) yNode.set(TRANSFORM_FLIP_HORIZONTAL, r.flipHorizontal);
}

function writeAppearancePartial(
  yNode: Y.Map<unknown>,
  p: Partial<NodeComponents['appearance']>,
): void {
  if (p.opacity !== undefined) yNode.set(APPEARANCE_OPACITY, p.opacity);
  if (p.visible !== undefined) yNode.set(APPEARANCE_VISIBLE, p.visible);
  if (p.locked !== undefined) yNode.set(APPEARANCE_LOCKED, p.locked);
  if (p.blendMode !== undefined) yNode.set(APPEARANCE_BLEND_MODE, p.blendMode);
}

function clearComponent(yNode: Y.Map<unknown>, key: OptionalComponentKey): void {
  switch (key) {
    case 'cornerRadius':        yNode.delete(CORNER_RADIUS); return;
    case 'cornerSmoothing':     yNode.delete(CORNER_SMOOTHING); return;
    case 'children':            yNode.delete(CHILDREN_CLIP); yNode.delete(CHILDREN_LAYOUT); return;
    case 'layoutChild':         yNode.delete(LAYOUT_CHILD); return;
    case 'constraints':
      yNode.delete(CONSTRAINTS_PRESENT); yNode.delete(CONSTRAINTS_HORIZONTAL); yNode.delete(CONSTRAINTS_VERTICAL); return;
    case 'layoutGrids':
      yNode.delete(LAYOUT_GRIDS_PRESENT); deletePrefixed(yNode, LAYOUT_GRID_ROW_PREFIX); deletePrefixed(yNode, LAYOUT_GRID_ORDER_PREFIX); return;
    case 'text':
      yNode.delete(TEXT_AUTO_RESIZE);
      yNode.delete(TEXT_VERTICAL_ALIGN);
      yNode.delete(TEXT_TRUNCATION);
      yNode.delete(TEXT_MAX_LINES);
      yNode.delete(TEXT_LEADING_TRIM);
      yNode.delete(TEXT_HANGING_PUNCTUATION);
      yNode.delete(TEXT_HANGING_LIST);
      yNode.delete(TEXT_DOC);
      return;
    case 'image':               yNode.delete(IMAGE_SRC); yNode.delete(IMAGE_FIT); yNode.delete(IMAGE_ADJUSTMENTS); yNode.delete(IMAGE_CROP); yNode.delete(IMAGE_TILE_SCALE); return;
    case 'points':              yNode.delete(POINTS); return;
    case 'arrowheads':          yNode.delete(ARROWHEADS_START); yNode.delete(ARROWHEADS_END); return;
    case 'path':                yNode.delete(PATH); return;
    case 'radialShape':         yNode.delete(RADIAL_SHAPE_POINT_COUNT); yNode.delete(RADIAL_SHAPE_INNER_RATIO); return;
    case 'exportSettings':
      yNode.delete(EXPORT_SETTINGS_PRESENT); deletePrefixed(yNode, EXPORT_SETTING_ROW_PREFIX); deletePrefixed(yNode, EXPORT_SETTING_ORDER_PREFIX); return;
    case 'component':           yNode.delete(COMPONENT_IS_COMPONENT); return;
    case 'componentSet':        yNode.delete(COMPONENT_SET_DEFAULT_VARIANT_ID); return;
    case 'instance':
      yNode.delete(INSTANCE_MAIN_COMPONENT_ID);
      yNode.delete(INSTANCE_ACTIVE_VARIANT_ID);
      return;
    case 'componentPropertyDefs':
      yNode.delete(COMPONENT_PROPERTY_DEFS_PRESENT);
      for (const field of yNode.keys()) {
        if (
          field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)
          || field.startsWith(COMPONENT_PROPERTY_DEF_ORDER_PREFIX)
        ) yNode.delete(field);
      }
      return;
    case 'componentPropertyRefs':
      yNode.delete(COMPONENT_PROPERTY_REF_VISIBLE);
      yNode.delete(COMPONENT_PROPERTY_REF_CHARACTERS);
      yNode.delete(COMPONENT_PROPERTY_REF_MAIN_COMPONENT);
      return;
    case 'componentProperties': yNode.delete(COMPONENT_PROPERTIES); return;
    case 'fills':               yNode.delete(FILLS); return;
    case 'strokes':             yNode.delete(STROKES); return;
    case 'effects':             yNode.delete(EFFECTS); return;
    case 'valueSources':        yNode.delete(VALUE_SOURCES); return;
    case 'variableModeOverrides': yNode.delete(MODE_OVERRIDES); return;
    default: {
      const _exhaustive: never = key;
      const nodeId = yNode.get(SYS_ID);
      throw new Error(
        `clearComponent: unhandled component key '${String(_exhaustive)}' on node '${String(nodeId)}'`,
      );
    }
  }
}

function writeText(yNode: Y.Map<unknown>, t: TextComponent): void {
  yNode.set(TEXT_AUTO_RESIZE, t.autoResize);
  yNode.set(TEXT_VERTICAL_ALIGN, t.verticalAlign);
  yNode.set(TEXT_TRUNCATION, t.textTruncation);
  yNode.set(TEXT_MAX_LINES, t.maxLines);
  yNode.set(TEXT_LEADING_TRIM, t.leadingTrim);
  yNode.set(TEXT_HANGING_PUNCTUATION, t.hangingPunctuation);
  yNode.set(TEXT_HANGING_LIST, t.hangingList);

  // The incoming `t.doc` is a Y.XmlFragment in a temp Y.Doc (factory created it
  // there). To attach it to *this* node's Y.Doc, round-trip via PM JSON: read
  // JSON from the temp fragment → create a fresh Y.XmlFragment under yNode →
  // hydrate it. After this, the new fragment is the canonical doc; the temp
  // Y.Doc can be garbage-collected by the caller.
  const fragment = new Y.XmlFragment();
  yNode.set(TEXT_DOC, fragment);
  hydrateTextFragment(fragment, textFragmentToPmJson(t.doc));
}

function writeTextPartial(yNode: Y.Map<unknown>, p: Partial<TextComponent>): void {
  // Container-level fields support partial update — the editor-side mutates
  // the doc via PM transactions, not via writeTextPartial, so `doc` is not
  // partial-updated here.
  if (p.autoResize !== undefined) yNode.set(TEXT_AUTO_RESIZE, p.autoResize);
  if (p.verticalAlign !== undefined) yNode.set(TEXT_VERTICAL_ALIGN, p.verticalAlign);
  if (p.textTruncation !== undefined) yNode.set(TEXT_TRUNCATION, p.textTruncation);
  if (p.maxLines !== undefined) yNode.set(TEXT_MAX_LINES, p.maxLines);
  if (p.leadingTrim !== undefined) yNode.set(TEXT_LEADING_TRIM, p.leadingTrim);
  if (p.hangingPunctuation !== undefined) yNode.set(TEXT_HANGING_PUNCTUATION, p.hangingPunctuation);
  if (p.hangingList !== undefined) yNode.set(TEXT_HANGING_LIST, p.hangingList);
  // If `p.doc` is ever set (rare — would mean wholesale doc replacement, e.g.
  // paste-as-text), perform the same detached-fragment replacement:
  if (p.doc !== undefined) {
    const json = textFragmentToPmJson(p.doc);
    const existing = yNode.get(TEXT_DOC) as Y.XmlFragment | undefined;
    if (existing) {
      // Replace content in place — observers on `existing` keep firing.
      while (existing.length > 0) existing.delete(0, 1);
      hydrateTextFragment(existing, json);
    } else {
      const fragment = new Y.XmlFragment();
      yNode.set(TEXT_DOC, fragment);
      hydrateTextFragment(fragment, json);
    }
  }
}

function writeImage(yNode: Y.Map<unknown>, i: ImageComponent): void {
  yNode.set(IMAGE_SRC, i.src);
  yNode.set(IMAGE_FIT, i.fit);
  // Optional tone / crop / tile fields — stored only when present so a plain
  // image keeps a minimal Y.Map (and the shadow rebuild leaves them undefined).
  if (i.adjustments !== undefined) yNode.set(IMAGE_ADJUSTMENTS, deepClone(i.adjustments));
  else yNode.delete(IMAGE_ADJUSTMENTS);
  if (i.cropTransform !== undefined) yNode.set(IMAGE_CROP, [...i.cropTransform]);
  else yNode.delete(IMAGE_CROP);
  if (i.tileScale !== undefined) yNode.set(IMAGE_TILE_SCALE, i.tileScale);
  else yNode.delete(IMAGE_TILE_SCALE);
}

function writeArrowheads(yNode: Y.Map<unknown>, a: ArrowheadComponent): void {
  yNode.set(ARROWHEADS_START, a.startArrowhead);
  yNode.set(ARROWHEADS_END, a.endArrowhead);
}

function writeValueSources(yNode: Y.Map<unknown>, b: Partial<ValueSourcesComponent>): void {
  if (!b.sources) return;
  let yMap = yNode.get(VALUE_SOURCES) as Y.Map<unknown> | undefined;
  if (!yMap) {
    yMap = new Y.Map<unknown>();
    yNode.set(VALUE_SOURCES, yMap);
  }
  // Diff-based update — wipe-and-refill loses concurrent edits in yjs.
  const nextKeys = new Set(Object.keys(b.sources));
  for (const k of [...yMap.keys()]) {
    if (!nextKeys.has(k)) yMap.delete(k);
  }
  for (const [k, v] of Object.entries(b.sources)) {
    const cur = yMap.get(k);
    if (!shallowEqual(cur, v)) yMap.set(k, v);
  }
}

function writeModeOverrides(yNode: Y.Map<unknown>, m: Partial<VariableModeOverridesComponent>): void {
  if (!m.overrides) return;
  let yMap = yNode.get(MODE_OVERRIDES) as Y.Map<string> | undefined;
  if (!yMap) {
    yMap = new Y.Map<string>();
    yNode.set(MODE_OVERRIDES, yMap);
  }
  // Diff-based update — wipe-and-refill loses concurrent edits in yjs.
  const nextKeys = new Set(Object.keys(m.overrides));
  for (const k of [...yMap.keys()]) {
    if (!nextKeys.has(k)) yMap.delete(k);
  }
  for (const [k, v] of Object.entries(m.overrides)) {
    if (yMap.get(k) !== v) yMap.set(k, v);
  }
}

/** 3 prefixed scalars (like `writeArrowheads`) — set only the fields present. */
function writeComponentPropertyRefs(yNode: Y.Map<unknown>, r: Partial<ComponentPropertyRefsComponent>): void {
  if (r.visible !== undefined) yNode.set(COMPONENT_PROPERTY_REF_VISIBLE, r.visible);
  if (r.characters !== undefined) yNode.set(COMPONENT_PROPERTY_REF_CHARACTERS, r.characters);
  if (r.mainComponent !== undefined) yNode.set(COMPONENT_PROPERTY_REF_MAIN_COMPONENT, r.mainComponent);
}

function writeConstraints(yNode: Y.Map<unknown>, c: Partial<ConstraintsComponent>): void {
  const horizontal = c.horizontal ?? yNode.get(CONSTRAINTS_HORIZONTAL);
  const vertical = c.vertical ?? yNode.get(CONSTRAINTS_VERTICAL);
  decodeCanonicalConstraints(horizontal, vertical);
  if (c.horizontal !== undefined) yNode.set(CONSTRAINTS_HORIZONTAL, c.horizontal);
  if (c.vertical !== undefined) yNode.set(CONSTRAINTS_VERTICAL, c.vertical);
  yNode.set(CONSTRAINTS_PRESENT, true);
}

function writeRadialShape(yNode: Y.Map<unknown>, c: Partial<RadialShapeComponent>): void {
  const pointCount = c.pointCount ?? yNode.get(RADIAL_SHAPE_POINT_COUNT);
  // `innerRatio` is a distinct field: present-in-patch means set/clear, absent
  // means leave the stored value untouched (mirrors the image optional fields).
  const innerRatio = 'innerRatio' in c
    ? c.innerRatio
    : (yNode.has(RADIAL_SHAPE_INNER_RATIO) ? yNode.get(RADIAL_SHAPE_INNER_RATIO) : undefined);
  // Validate the MERGED result against the persisted model — fail closed,
  // never store corrupt geometry.
  decodeCanonicalRadialShape(pointCount, innerRatio);
  if (c.pointCount !== undefined) yNode.set(RADIAL_SHAPE_POINT_COUNT, c.pointCount);
  if ('innerRatio' in c) {
    if (c.innerRatio !== undefined) yNode.set(RADIAL_SHAPE_INNER_RATIO, c.innerRatio);
    else yNode.delete(RADIAL_SHAPE_INNER_RATIO);
  }
}

interface StoredKeyedRow<T> {
  item: T;
  order: number;
}

function keyedRowsForWrite<T extends object>(
  yNode: Y.Map<unknown>, prefix: string, orderPrefix: string,
): Array<{ id: string; item: T; order: number }> {
  const byId = new Map<string, { id: string; item: T; order: number }>();
  for (const [field, value] of yNode) {
    if (!field.startsWith(prefix)) continue;
    const id = decodeURIComponent(field.slice(prefix.length));
    const rec = value as StoredKeyedRow<T> | undefined;
    if (rec) byId.set(id, { id, item: rec.item, order: rec.order });
  }
  for (const [field, value] of yNode) {
    if (!field.startsWith(orderPrefix) || typeof value !== 'number') continue;
    const id = decodeURIComponent(field.slice(orderPrefix.length));
    const entry = byId.get(id);
    if (entry) entry.order = value;
  }
  return [...byId.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function stableRowHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** Initial detached-shell writer: no reads from the unattached Y.Map. */
function writeInitialKeyedRows<T extends object>(
  yNode: Y.Map<unknown>, presenceKey: string, prefix: string, items: readonly T[],
): void {
  yNode.set(presenceKey, true);
  const occurrences = new Map<string, number>();
  items.forEach((item, order) => {
    const hash = stableRowHash(item);
    const occurrence = occurrences.get(hash) ?? 0;
    occurrences.set(hash, occurrence + 1);
    const id = `initial:${hash}:${occurrence}`;
    yNode.set(`${prefix}${encodeURIComponent(id)}`, {
      item: deepClone(item), order,
    } satisfies StoredKeyedRow<T>);
  });
}

/** Diff a public array onto independently mergeable stable row ids. */
function writeKeyedRows<T extends object>(
  yNode: Y.Map<unknown>,
  presenceKey: string,
  prefix: string,
  orderPrefix: string,
  desired: readonly T[],
): void {
  const current = keyedRowsForWrite<T>(yNode, prefix, orderPrefix);
  const unused = new Set(current.map((entry) => entry.id));
  const assigned: Array<{ id: string; item: T; order: number; previous?: T }> = [];

  // Preserve identity for unchanged rows even when an earlier row was removed.
  for (const item of desired) {
    const exact = current.find((entry) => unused.has(entry.id) && JSON.stringify(entry.item) === JSON.stringify(item));
    if (!exact) {
      assigned.push({ id: '', item, order: assigned.length });
      continue;
    }
    unused.delete(exact.id);
    assigned.push({ id: exact.id, item, order: exact.order, previous: exact.item });
  }
  // Remaining same-position rows are edits, not delete+add.
  assigned.forEach((entry, index) => {
    if (entry.id) return;
    const positional = current[index];
    if (positional && unused.has(positional.id)) {
      unused.delete(positional.id);
      entry.id = positional.id;
      entry.order = positional.order;
      entry.previous = positional.item;
      return;
    }
    const base = `new:${yNode.doc?.clientID ?? 0}:${stableRowHash(entry.item)}`;
    let id = base;
    let suffix = 1;
    while (current.some((candidate) => candidate.id === id) || assigned.some((candidate) => candidate !== entry && candidate.id === id)) {
      id = `${base}:${suffix++}`;
    }
    entry.id = id;
    entry.order = index;
  });

  for (const id of unused) {
    yNode.delete(`${prefix}${encodeURIComponent(id)}`);
    yNode.delete(`${orderPrefix}${encodeURIComponent(id)}`);
  }
  for (const entry of assigned) {
    if (entry.previous && JSON.stringify(entry.previous) === JSON.stringify(entry.item)) continue;
    yNode.set(`${prefix}${encodeURIComponent(entry.id)}`, {
      item: deepClone(entry.item), order: entry.order,
    } satisfies StoredKeyedRow<T>);
  }
  const currentSurvivors = current.filter((entry) => !unused.has(entry.id)).map((entry) => entry.id);
  const desiredIds = assigned.map((entry) => entry.id);
  const orderChanged = JSON.stringify(currentSurvivors) !== JSON.stringify(desiredIds);
  if (orderChanged) {
    desiredIds.forEach((id, order) => yNode.set(`${orderPrefix}${encodeURIComponent(id)}`, order));
  }
  yNode.set(presenceKey, true);
}

function deletePrefixed(yNode: Y.Map<unknown>, prefix: string): void {
  for (const key of [...yNode.keys()]) if (key.startsWith(prefix)) yNode.delete(key);
}

interface StoredComponentPropertyDef {
  definition: ComponentPropertyDefsComponent['definitions'][number];
  order: number;
}

/**
 * Each definition is one independently mergeable top-level Y.Map entry, so
 * peers adding or editing distinct ids concurrently preserve both changes.
 * The value is a JSON record because edits to one definition are an intentional
 * per-definition LWW unit; ordering metadata has a stable-id tie-break.
 */
function writeComponentPropertyDefs(
  yNode: Y.Map<unknown>,
  c: Partial<ComponentPropertyDefsComponent>,
): void {
  if (!c.definitions) return;
  const current = componentPropertyDefsForWrite(yNode);
  const desiredIds = new Set(c.definitions.map((def) => def.id));
  for (const id of current.keys()) {
    if (desiredIds.has(id)) continue;
    yNode.delete(componentPropertyDefKey(id));
    yNode.delete(`${COMPONENT_PROPERTY_DEF_ORDER_PREFIX}${encodeURIComponent(id)}`);
  }
  c.definitions.forEach((definition, order) => {
    const next: StoredComponentPropertyDef = { definition: deepClone(definition), order };
    const key = componentPropertyDefKey(definition.id);
    const visible = current.get(definition.id);
    const stored = yNode.get(key);
    if (!visible || JSON.stringify(visible.definition) !== JSON.stringify(definition)) {
      if (JSON.stringify(stored) !== JSON.stringify(next)) yNode.set(key, next);
    }
    if (visible?.order !== order) {
      yNode.set(`${COMPONENT_PROPERTY_DEF_ORDER_PREFIX}${encodeURIComponent(definition.id)}`, order);
    }
  });
  yNode.set(COMPONENT_PROPERTY_DEFS_PRESENT, true);
}

function componentPropertyDefsForWrite(yNode: Y.Map<unknown>): Map<string, StoredComponentPropertyDef> {
  const out = new Map<string, StoredComponentPropertyDef>();
  for (const [field, value] of yNode) {
    if (!field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)) continue;
    const id = decodeURIComponent(field.slice(COMPONENT_PROPERTY_DEF_PREFIX.length));
    const rec = value as StoredComponentPropertyDef | undefined;
    if (rec) out.set(id, { definition: rec.definition, order: rec.order });
  }
  for (const [field, value] of yNode) {
    if (!field.startsWith(COMPONENT_PROPERTY_DEF_ORDER_PREFIX) || typeof value !== 'number') continue;
    const id = decodeURIComponent(field.slice(COMPONENT_PROPERTY_DEF_ORDER_PREFIX.length));
    const entry = out.get(id);
    if (entry) entry.order = value;
  }
  return out;
}

/**
 * Nested `Y.Map<defId, value>` — mirrors `writeModeOverrides`'s CRDT-friendly
 * per-key write, but is ADDITIVE: unlike modeOverrides (which treats the
 * partial as the full desired set and deletes absent keys), this NEVER deletes
 * keys absent from the incoming partial. Each `setInstanceProperty` writes ONE
 * defId, so a second write on a different defId must not clobber the first —
 * that per-property merge is the whole reason this carrier is a Y.Map, not a
 * blob. Only writes changed keys to keep CRDT churn minimal. Individual
 * removal uses `removeComponentPropertyValue`, which
 * deletes from this same nested map in place.
 */
function writeComponentProperties(yNode: Y.Map<unknown>, c: Partial<ComponentPropertiesComponent>): void {
  if (!c.values) return;
  let yMap = yNode.get(COMPONENT_PROPERTIES) as Y.Map<string | boolean> | undefined;
  if (!yMap) {
    yMap = new Y.Map<string | boolean>();
    yNode.set(COMPONENT_PROPERTIES, yMap);
  }
  for (const [k, v] of Object.entries(c.values)) {
    if (yMap.get(k) !== v) yMap.set(k, v);
  }
}

function writeArrayCollection<T extends object>(
  yNode: Y.Map<unknown>,
  key: string,
  items: ReadonlyArray<T>,
): void {
  const arr = new Y.Array<Y.Map<unknown>>();
  yNode.set(key, arr);
  const yMaps: Y.Map<unknown>[] = [];
  let prev: string | null = null;
  for (const item of items) {
    const ym = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(item)) ym.set(k, deepClone(v));
    const idx = indexAfter(prev);
    ym.set(SYS_INDEX, idx);
    prev = idx;
    yMaps.push(ym);
  }
  if (yMaps.length) arr.push(yMaps);
}
