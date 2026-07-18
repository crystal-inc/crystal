import type { LocalScene, SceneGraph } from '@repo/engine/scene';
import {
  getGeometryConfig,
  getParentingConfigByType,
  hasComponent,
  NODE_TYPES,
  type ArrowheadComponent,
  type BaseNode,
  type ComponentPropertyDef,
  type ImageComponent,
  type NodeComponents,
  type PathComponent,
  type PointsComponent,
  type SubPath,
} from '@repo/engine/nodes';
import { nodeToSubPaths } from '@repo/engine/paths';
import { borderRegion, type RectCornerRadii } from '@repo/engine/geometry';
import type { BlendMode, Effect, Fill, Stroke } from '@repo/paint';
import {
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  REMOVE_SIZE,
  CORE_OFFSETS,
  CORE_FLAGS,
  KINDS_V2,
  BLEND_MODES,
  SECTION_BITS,
  OPS,
  HEADER_FLAGS,
  DELTA_MAGIC_BYTES,
  DELTA_V2_VERSION,
} from './generated/deltaLayoutV2';
import {
  assertU16Count,
  encodeComponentProps,
  encodeEffect,
  encodeFill,
  encodeImageRef,
  encodePath,
  encodePoints,
  encodeStroke,
  encodeText,
  measureComponentProps,
  measureEffect,
  measureFill,
  measureImageRef,
  measurePath,
  measurePoints,
  measureStroke,
  measureText,
  type FlatComponentProps,
  type FlatPropValue,
  type FlatTextDoc,
  type StrokeWireItem,
} from './encodeSections';
import { flattenTextDoc } from './flattenTextDoc';
import { mergedEntries } from './mergeLocalScene';
import { ensureAssetLoaded } from './assetRegistry';

/** REORDER body header: parent u32 + child count u32. */
const REORDER_BODY_HEADER_SIZE = 8;
/** Each REORDER child list entry is one interned u32. */
const REORDER_CHILD_ID_SIZE = 4;

/**
 * The TS WRITER of the renderer-v2 delta boundary (full serializer).
 *
 * Reads the MERGED scene — the committed {@link SceneGraph} with the
 * {@link LocalScene} overlay applied (ghosts, hides, overrides, reparents,
 * reorders) — and produces compact binary delta `ArrayBuffer`s the Rust render
 * core applies to its scene mirror. Wire scope: every node type, with
 * multi-paint fills/strokes, effects, points, paths, image asset references,
 * and text docs (paragraphs + spans + a trailing UTF-8 blob) as
 * variable-length sections after a fixed 64 B CORE block.
 *
 * Three ops: UPSERT (CORE + sections), REMOVE (interned id), REORDER (parent +
 * FULL ordered child list — emitted whenever the graph's child order diverges
 * from the order the Rust mirror would predictably hold, see
 * `reconcileChildOrder`).
 *
 * OVERLAY CONTRACT: bulk iterates `mergedEntries(localScene)` and serializes
 * each entry under its EFFECTIVE parent (`entry.parentId`, never
 * `node.parentId` — a reparented real node keeps its committed `parentId`
 * field). While an overlay is ACTIVE, `serializeIncremental()` emits an
 * O(overlay) diff (task 9b.1) — only the changed overlay entries + the normal
 * committed-graph dirty-pull — NEVER a per-frame re-bulk of the untouched
 * committed scene (see `serializeOverlayIncremental`). When the overlay is
 * pass-through (disabled or empty), the plain committed-graph dirty-pull runs.
 *
 * FORWARD-PARENT-REFERENCE CONTRACT: incremental UPSERTs may reference a
 * parent id BEFORE that parent's own UPSERT in the same buffer (only bulk is
 * guaranteed parents-first), so non-bulk readers must tolerate forward
 * references — the Rust mirror already does.
 */
export class DeltaSerializerV2 {
  private readonly graph: SceneGraph;
  private readonly localScene: LocalScene;

  /**
   * Intern table mapping string node ids to compact u32 ids the binary
   * protocol speaks. Monotonic counter starting at 1 — 0 is reserved for the
   * root / null parent. REMOVE retires an id (the number is NOT reused).
   */
  private readonly interned = new Map<string, number>();
  private nextInternId = 1;

  /**
   * `src → assetId` intern map for image sections (monotonic from 1). The
   * actual bytes transfer is task C.5 — only the id crosses the wire here.
   * NOT reset by a bulk: asset identity outlives the node id space.
   */
  private readonly assetIds = new Map<string, number>();
  private nextAssetId = 1;

  /**
   * `{family,weight,italic}` → fontId intern map for text spans (monotonic from
   * 1). The fontId is the key `register_font` (A.4) keys its loaded face on, so
   * — like `assetIds` — font identity outlives the node id space and is NOT
   * reset by a bulk.
   */
  private readonly fontIds = new Map<string, number>();
  private nextFontId = 1;

  /**
   * `componentPropertyDef.id` (string) → interned u32 for the componentProps
   * section (B.1a). BOTH sides of a property reference this: a variant-child's
   * `componentPropertyReferences` (def-ids it binds to) AND an instance's
   * `componentProperties` value keys — so the Rust reader can match a child's
   * `visible` ref against the instance's value by the same interned id. Like the
   * font / asset intern maps, monotonic from 1 and NOT reset by a bulk (property
   * identity outlives the node id space).
   */
  private readonly componentPropDefIds = new Map<string, number>();
  private nextComponentPropDefId = 1;

  /** Current ids of nodes that own component-property definitions. Remembered
   * across incrementals so definition removal is detectable without an O(N)
   * scan on every ordinary node edit. */
  private readonly componentDefOwnerIds = new Set<string>();

  /**
   * Mirror of the child order the Rust pool holds, per emitted parent (`null`
   * key = root). Drives both the REORDER diff (see `reconcileChildOrder`) and
   * the recursive intern retirement on REMOVE (the engine's cascading
   * `removeNode` surfaces only the container's id, so descendants are walked
   * through this map — fixing v1's accepted intern leak).
   */
  private readonly childOrder = new Map<string | null, string[]>();

  /** Parent each emitted node was last serialized under (`null` = root). */
  private readonly parentOf = new Map<string, string | null>();

  /**
   * The set of overlay-affected ids the LAST active-overlay frame emitted, with
   * what it emitted (effective parent + a content key of the serialized node).
   * The incremental overlay diff compares the CURRENT overlay-affected set
   * against this to decide what changed (UPSERT), vanished (REMOVE / restore to
   * committed), or stayed identical (skip). Empty while the overlay is
   * pass-through. See `serializeOverlayIncremental`.
   */
  private overlayPrev = new Map<string, OverlayEmitState>();

  /**
   * Whether the previous `serialize*` saw an ACTIVE overlay. Drives the
   * activate (pass-through → active) and clear (active → pass-through)
   * transitions: a bulk resets it to false; an active-overlay incremental sets
   * it true. When it's true and the overlay just went pass-through, the diff
   * still runs once to emit the "return to committed" delta.
   */
  private overlayWasActive = false;

  /** Unsubscribe handle for the LocalScene subscription (see `dispose`). */
  private readonly unsubscribeOverlay: () => void;

  /**
   * `graph` is still required alongside the overlay: the dirty-pull drain and
   * the incremental diff read the committed scene directly (a `LocalScene`
   * doesn't expose its mainScene).
   */
  constructor(graph: SceneGraph, localScene: LocalScene) {
    this.graph = graph;
    this.localScene = localScene;
    // The overlay diff recomputes the overlay-affected set directly each frame,
    // so it does NOT need a change flag. The subscription is retained only so
    // `dispose()` has something to release (and to keep the serializer in the
    // overlay's subscriber set, matching the page-switch leak contract — see
    // `dispose`); its body is intentionally empty.
    this.unsubscribeOverlay = localScene.subscribe(() => {});
  }

  /**
   * Release the LocalScene subscription. MUST be called when the serializer is
   * retired (e.g. a page switch constructs a new serializer for a new graph
   * against the SAME long-lived LocalScene — without this, the dead closure
   * pins the serializer + its old SceneGraph in the overlay's subscriber set).
   */
  dispose(): void {
    this.unsubscribeOverlay();
  }

  /**
   * Returns the interned u32 for a live node id, or `undefined` when the id
   * isn't interned (never seen, or retired by a REMOVE).
   */
  internedId(nodeId: string): number | undefined {
    return this.interned.get(nodeId);
  }

  /**
   * Resolve (assigning on first sight) the wire fontId for a `(family, weight,
   * italic)` tuple — the SAME id `fontIdFor` writes into every span of that
   * tuple. The serializer is the SOURCE OF TRUTH for the wire id, so the font
   * PUSH (`register_font`) must register the face's bytes under THIS id: the
   * Rust mirror resolves a span's face by the alias `{fontId}-{weight}-{style}`
   * (see `apply_delta_v2.rs::font_alias`), which `register_font` keys on too,
   * so a tuple's run renders as the registered face only when the push used the
   * id this method returns.
   *
   * Idempotent — the same tuple always returns the same id within a serializer
   * instance (the intern map is NOT reset by a bulk). Mirrors `internedId`'s
   * role for node ids: external code (the bootstrap font-push) drives this to
   * stay in lockstep with what the serializer writes on the wire.
   */
  resolveFontId(family: string, weight: number, italic: boolean): number {
    return this.fontIdFor(family, weight, italic);
  }

  /**
   * Resolve (assigning on first sight) the wire assetId for an image `src` — the
   * SAME id `assetIdFor` writes into every image section of that src. The
   * serializer is the SOURCE OF TRUTH for the wire id, so the asset PUSH
   * (`register_asset`) must register the bytes under THIS id: the Rust mirror
   * resolves an image node's bitmap by `asset_id` (see `render/images.rs`), so a
   * node's image paints only when the push used the id this method returns.
   *
   * Idempotent — the same src always returns the same id within a serializer
   * instance (the intern map is NOT reset by a bulk). Mirrors `resolveFontId`'s
   * role for fonts: external code (the engine's asset-push) drives this to stay
   * in lockstep with what the serializer writes on the wire.
   */
  resolveAssetId(src: string): number {
    return this.assetIdFor(src);
  }

  /** Intern a node id, assigning a fresh monotonic u32 on first sight. */
  private intern(nodeId: string): number {
    const existing = this.interned.get(nodeId);
    if (existing !== undefined) return existing;
    const id = this.nextInternId++;
    this.interned.set(nodeId, id);
    return id;
  }

  /**
   * Full MERGED-scene snapshot (committed graph + LocalScene overlay). Sets
   * the header BULK flag and RESETS the intern table + child-order mirror (a
   * bulk delta re-establishes the id space from scratch). Records are emitted
   * in `mergedEntries` order — DFS, parents before children, children in the
   * EFFECTIVE sibling order — and that order DEFINES the mirror's bulk
   * z-order, so no REORDER records are needed. Each record serializes under
   * `entry.parentId` (the effective parent), never `node.parentId`.
   */
  serializeBulk(): ArrayBuffer {
    this.interned.clear();
    this.nextInternId = 1;
    this.childOrder.clear();
    this.parentOf.clear();
    this.componentDefOwnerIds.clear();
    // A bulk re-establishes the merged scene wholesale. Snapshot the overlay's
    // current contribution so the next incremental diffs against THIS bulk's
    // state (not a stale prior frame) — and record whether the bulk emitted an
    // active overlay so the clear transition fires exactly once.
    this.overlayPrev = this.snapshotOverlayEmit();
    this.overlayWasActive = this.overlayActive();

    // Every node type maps to a wire kind (text is kind 10 since phase 5), so
    // `mergedEntries` (parents-before-children, effective sibling order) is
    // emitted as-is — that order DEFINES the mirror's bulk z-order.
    const records: RecordV2[] = [];
    for (const { node, parentId } of mergedEntries(this.localScene)) {
      records.push({ op: OPS.UPSERT, node, parentId });
      this.intern(node.id);
      this.parentOf.set(node.id, parentId);
      appendTo(this.childOrder, parentId, node.id);
      if (node.components.componentPropertyDefs !== undefined) {
        this.componentDefOwnerIds.add(node.id);
      }
    }

    // Drain the dirty accumulators — a bulk re-establishes everything, so any
    // pending incremental state is stale. Touched FIRST (drain-order contract:
    // getRecentChangedNodeIds clears the touched accumulator as a side effect).
    void this.graph.getRecentTouchedComponents();
    void this.graph.getRecentChangedNodeIds();

    return this.encode(records, HEADER_FLAGS.BULK);
  }

  /**
   * Incremental delta from the engine's dirty-pull. A changed node absent from
   * the graph (or no longer serializable) → REMOVE + recursive intern
   * retirement; present + serializable → UPSERT. After processing the changed
   * ids, each affected parent's child order is reconciled against the order
   * the mirror predictably holds — divergence emits a REORDER (full list).
   *
   * OVERLAY DIFF (task 9b.1): while an overlay is ACTIVE — or just transitioned
   * active → pass-through this frame — the delta is O(overlay), not O(scene).
   * The committed graph does NOT change during a drag/preview (the gesture
   * writes to PRESENCE + the LocalScene overlay, never the Yjs graph), so the
   * committed nodes are already in the Rust mirror from the last committed-graph
   * delta / bulk. Only the overlay's contribution moves between two frames, so
   * `serializeOverlayIncremental` emits exactly the changed overlay entries
   * (ghosts + overridden/reparented/hidden/reordered reals) PLUS the normal
   * committed-graph dirty-pull (a committed edit CAN still land mid-overlay).
   * No re-bulk → the Rust tile cache is no longer invalidated wholesale each
   * frame; only the changed nodes' tiles dirty (the 212ms→<16ms win).
   *
   * The diff is byte-identical to what a `serializeBulk()` would have produced
   * that frame (the bulk is the equivalence reference — covered by
   * `DeltaSerializerV2.overlay.test.ts`).
   *
   * DRAIN-ORDER CONTRACT (load-bearing): `getRecentChangedNodeIds()` clears
   * the touched accumulator as a side effect, so `getRecentTouchedComponents()`
   * MUST be drained FIRST. v2 re-emits whole nodes (no per-component diffing),
   * but the drain keeps the engine's accumulator semantics intact.
   *
   * SHARED-DRAIN CONTRACT (`changedIds` arg): `getRecentChangedNodeIds()` is a
   * DRAIN-ONCE accumulator — the FIRST consumer to call it clears it. When the
   * serializer runs behind the renderer's `DirtyTracker` (the forked
   * `RenderCoreCanvasEngine`), the tracker's `poll()` ALREADY drained the graph
   * before this serialize, so a second pull here would come back EMPTY and the
   * delta would silently drop every committed edit (the text-edit-no-repaint
   * bug). Callers that own the drain pass the tracker's already-flushed node-id
   * set in `changedIds`; this serializer then consumes THAT set and does NOT
   * touch the graph accumulators. Standalone callers (the integration spike,
   * tests) omit the arg and the serializer pulls + drains the graph itself — the
   * single-consumer case where competing for the drain is correct.
   */
  serializeIncremental(changedIds?: ReadonlySet<string>): ArrayBuffer {
    if (this.overlayActive() || this.overlayWasActive) {
      return this.serializeOverlayIncremental(changedIds);
    }

    return this.serializeCommittedIncremental(this.withDependentInstances(changedIds ?? this.drainGraphChanges()));
  }

  /** A source-set definition/default edit changes every instance's effective
   * property values even though the instance Y.Map itself was untouched. */
  private withDependentInstances(changedIds: ReadonlySet<string>): ReadonlySet<string> {
    const sourceSets = new Set<string>();
    for (const id of changedIds) {
      const wasOwner = this.componentDefOwnerIds.has(id);
      const isOwner = this.graph.getNode(id)?.components.componentPropertyDefs !== undefined;
      if (wasOwner || isOwner) sourceSets.add(id);
      if (isOwner) this.componentDefOwnerIds.add(id);
      else this.componentDefOwnerIds.delete(id);
    }
    if (sourceSets.size === 0) return changedIds;
    const expanded = new Set(changedIds);
    for (const node of this.graph.getAllNodes().values()) {
      const setId = node.components.instance?.mainComponentId;
      if (setId !== undefined && sourceSets.has(setId)) expanded.add(node.id);
    }
    return expanded;
  }

  /**
   * Drain the graph's changed-node accumulator (the single-consumer path).
   * Honors the drain-order contract — touched FIRST (so its accumulator isn't
   * cleared out from under it), then the changed ids.
   */
  private drainGraphChanges(): ReadonlySet<string> {
    void this.graph.getRecentTouchedComponents();
    return this.graph.getRecentChangedNodeIds();
  }

  /** The committed-graph incremental body, over an already-resolved changed set. */
  private serializeCommittedIncremental(changedIds: ReadonlySet<string>): ArrayBuffer {
    const records: RecordV2[] = [];
    const affectedParents = new Set<string | null>();
    /** Ids newly arrived under each parent, in UPSERT emission order — the
     *  order the mirror's upsert APPENDS them to the parent's child list. */
    const arrivals = new Map<string | null, string[]>();

    for (const nodeId of changedIds) {
      const node = this.graph.getNode(nodeId);

      if (node === undefined) {
        // Removed from the graph → REMOVE (if it was ever emitted). A direct
        // removeNode surfaces every descendant too (each Y.Map entry is
        // deleted), but a subtree that LEAVES the serializable scene (reparent
        // under a text ancestor) surfaces only its root — the recursive
        // retirement through our own childOrder mirror covers both paths, so
        // interned ids never leak and an already-retired id is skipped here.
        if (!this.interned.has(nodeId)) continue;
        const removeId = this.interned.get(nodeId);
        if (removeId === undefined) continue;
        affectedParents.add(this.parentOf.get(nodeId) ?? null);
        records.push({ op: OPS.REMOVE, removeId });
        this.retireSubtree(nodeId);
        continue;
      }

      if (!this.isSerializable(node)) {
        // Present but outside the serializable scene (text, or (re)parented
        // under a text ancestor). If it was ever emitted, leaving the
        // serializable scene IS a removal for the reader.
        const staleId = this.interned.get(nodeId);
        if (staleId !== undefined) {
          affectedParents.add(this.parentOf.get(nodeId) ?? null);
          records.push({ op: OPS.REMOVE, removeId: staleId });
          this.retireSubtree(nodeId);
        }
        continue;
      }

      const wasEmitted = this.interned.has(nodeId);
      const oldParent = this.parentOf.get(nodeId) ?? null;
      // Pass-through overlay (the gate above): effective parent == committed.
      records.push({ op: OPS.UPSERT, node, parentId: node.parentId });
      this.intern(nodeId);
      const newParent = node.parentId;

      if (!wasEmitted || oldParent !== newParent) {
        // Brand-new id, or a reparent: the mirror's upsert APPENDS it at the
        // END of the new parent's child list.
        if (wasEmitted) affectedParents.add(oldParent);
        affectedParents.add(newParent);
        appendTo(arrivals, newParent, nodeId);
        this.parentOf.set(nodeId, newParent);
        if (!wasEmitted) {
          // Fresh arrival to the serializable scene: a subtree moving BACK
          // from under a text ancestor surfaces only its root in changedIds
          // (the engine fires no per-descendant signal for a reparent), so its
          // previously-retired descendants must be re-emitted here or they
          // stay orphaned in the mirror until the next bulk.
          this.emitUninternedDescendants(nodeId, records, arrivals, affectedParents);
        }
      } else {
        // Same parent — but SYS_INDEX may have moved it within the list (the
        // mirror keeps its position). Reconcile detects the divergence.
        affectedParents.add(newParent);
      }
    }

    for (const parent of affectedParents) {
      this.reconcileChildOrder(parent, arrivals.get(parent), records);
    }

    // Pass-through frame: the overlay contributes nothing, so any prior overlay
    // snapshot is stale — clear it so a later activate diffs from empty.
    this.overlayWasActive = false;
    if (this.overlayPrev.size > 0) this.overlayPrev.clear();

    return this.encode(records, 0);
  }

  /**
   * INCREMENTAL OVERLAY DIFF (task 9b.1). Emits an O(overlay) delta while the
   * overlay is active — never re-bulking the untouched committed scene.
   *
   * Two id sources are processed this frame:
   * 1. The overlay-affected ids — ghosts + reparented/overridden/hidden/reordered
   *    reals — read straight from `LocalScene`'s introspection iterators. Each is
   *    diffed against `overlayPrev` (its last-emitted effective parent + content
   *    key): new/changed → UPSERT at the EFFECTIVE parent; an id that LEFT the
   *    overlay-affected set → restored to its committed state (or REMOVE for a
   *    vanished ghost / a now-hidden node).
   * 2. The committed-graph dirty-pull (`getRecentChangedNodeIds`) — a committed
   *    edit can still land mid-overlay. Each changed id is re-emitted via its
   *    EFFECTIVE (merge-applied) node so an override layered on it survives.
   *
   * Every UPSERT serializes `getEffectiveNode(id)` under `getEffectiveParentId(id)`
   * — the SAME merge the bulk path's `mergedEntries` performs — so the merge
   * semantics (override deep-merge, effective parent, instance-kind C.7) are
   * identical; only the SELECTION of what to emit differs.
   *
   * Child order is reconciled ONLY for parents whose effective child set changed
   * (`reconcileEffectiveChildOrder` reads `getEffectiveChildEntries`).
   *
   * DRAIN-ORDER CONTRACT: `getRecentTouchedComponents()` is drained before
   * `getRecentChangedNodeIds()` (the latter clears the touched accumulator).
   */
  private serializeOverlayIncremental(changedIds?: ReadonlySet<string>): ArrayBuffer {
    // Shared-drain contract (see `serializeIncremental`): consume the caller's
    // already-flushed set when provided, else drain the graph ourselves.
    const committedChanged = this.withDependentInstances(changedIds ?? this.drainGraphChanges());

    const records: RecordV2[] = [];
    const affectedParents = new Set<string | null>();
    /** Ids newly arrived under each parent, in UPSERT emission order. */
    const arrivals = new Map<string | null, string[]>();

    // The CURRENT overlay-affected set + its freshly-computed emit state.
    const current = this.snapshotOverlayEmit();

    // ── 1. Overlay-affected ids: new / changed / unchanged. ────────────────
    for (const [id, state] of current) {
      const prev = this.overlayPrev.get(id);
      if (prev !== undefined && prev.parent === state.parent && prev.key === state.key) {
        continue; // identical to last frame — nothing to emit.
      }
      this.emitEffectiveUpsert(id, records, arrivals, affectedParents);
    }

    // ── 2. Ids that LEFT the overlay-affected set this frame. ──────────────
    for (const id of this.overlayPrev.keys()) {
      if (current.has(id)) continue;
      this.restoreFromOverlay(id, records, arrivals, affectedParents);
    }

    // ── 3. Committed-graph dirty-pull (a committed edit landing mid-overlay).
    for (const nodeId of committedChanged) {
      if (current.has(nodeId)) continue; // already handled via the overlay pass.
      const effective = this.localScene.getEffectiveNode(nodeId);
      if (effective === undefined) {
        // Removed (or hidden, but hidden is in `current` so this is a real
        // removal). REMOVE if it was emitted.
        if (this.interned.has(nodeId)) {
          const removeId = this.interned.get(nodeId);
          if (removeId !== undefined) {
            affectedParents.add(this.parentOf.get(nodeId) ?? null);
            records.push({ op: OPS.REMOVE, removeId });
            this.retireSubtree(nodeId);
          }
        }
        continue;
      }
      this.emitEffectiveUpsert(nodeId, records, arrivals, affectedParents);
    }

    for (const parent of affectedParents) {
      this.reconcileEffectiveChildOrder(parent, arrivals.get(parent), records);
    }

    // Commit this frame's overlay snapshot + active-state for the next diff.
    this.overlayPrev = current;
    this.overlayWasActive = this.overlayActive();

    return this.encode(records, 0);
  }

  /**
   * Build the current overlay-affected emit snapshot: every ghost + every
   * reparented / overridden / hidden / reordered real id → its effective parent
   * and a content key of the serialized node (`null` key for a hidden id, whose
   * effective node is undefined). O(overlay).
   */
  private snapshotOverlayEmit(): Map<string, OverlayEmitState> {
    const out = new Map<string, OverlayEmitState>();
    const add = (id: string): void => {
      if (out.has(id)) return;
      const node = this.localScene.getEffectiveNode(id);
      const parent = node === undefined ? null : (this.localScene.getEffectiveParentId(id) ?? null);
      out.set(id, {
        parent,
        key: node === undefined ? HIDDEN_KEY : overlayContentKey(node),
      });
    };
    for (const id of this.localScene.ghostIds()) add(id);
    for (const id of this.localScene.reparentedIds()) add(id);
    for (const id of this.localScene.overriddenIds()) add(id);
    for (const id of this.localScene.hiddenIds()) add(id);
    for (const id of this.localScene.reorderedIds()) add(id);
    return out;
  }

  /**
   * UPSERT a node at its EFFECTIVE parent (the merge the bulk path performs).
   * A hidden node's effective node is undefined → REMOVE (recursive in the pool).
   * On a (re)arrival to the merged scene, any not-yet-interned descendants are
   * re-emitted (an unhide / reparent-back surfaces only the root).
   */
  private emitEffectiveUpsert(
    id: string,
    records: RecordV2[],
    arrivals: Map<string | null, string[]>,
    affectedParents: Set<string | null>,
  ): void {
    const node = this.localScene.getEffectiveNode(id);
    if (node === undefined) {
      // Hidden (or otherwise gone from the merged view) → REMOVE if emitted.
      if (!this.interned.has(id)) return;
      const removeId = this.interned.get(id);
      if (removeId === undefined) return;
      affectedParents.add(this.parentOf.get(id) ?? null);
      records.push({ op: OPS.REMOVE, removeId });
      this.retireSubtree(id);
      return;
    }
    const parent = this.localScene.getEffectiveParentId(id) ?? null;
    const wasEmitted = this.interned.has(id);
    const oldParent = this.parentOf.get(id) ?? null;

    records.push({ op: OPS.UPSERT, node, parentId: parent });
    this.intern(id);

    if (!wasEmitted || oldParent !== parent) {
      if (wasEmitted) affectedParents.add(oldParent);
      affectedParents.add(parent);
      appendTo(arrivals, parent, id);
      this.parentOf.set(id, parent);
      if (!wasEmitted) this.emitUninternedEffectiveDescendants(id, records, arrivals, affectedParents);
    } else {
      // Same parent — index may have shifted; reconcile detects divergence.
      affectedParents.add(parent);
    }
  }

  /**
   * An id that LEFT the overlay-affected set (override / reparent / reorder
   * released, or a ghost removed). Restore it to its COMMITTED state:
   * - committed node present → UPSERT it under its committed parent (drops the
   *   override / reparent override; the pool re-links it if the parent changed).
   * - committed node absent (it was a ghost) → REMOVE.
   */
  private restoreFromOverlay(
    id: string,
    records: RecordV2[],
    arrivals: Map<string | null, string[]>,
    affectedParents: Set<string | null>,
  ): void {
    // Re-reading through the effective view (the id is no longer overlay-keyed,
    // so this returns the committed node / parent) keeps a single merge path.
    const node = this.localScene.getEffectiveNode(id);
    if (node === undefined) {
      // Vanished ghost.
      if (!this.interned.has(id)) return;
      const removeId = this.interned.get(id);
      if (removeId === undefined) return;
      affectedParents.add(this.parentOf.get(id) ?? null);
      records.push({ op: OPS.REMOVE, removeId });
      this.retireSubtree(id);
      return;
    }
    const parent = this.localScene.getEffectiveParentId(id) ?? null;
    const wasEmitted = this.interned.has(id);
    const oldParent = this.parentOf.get(id) ?? null;
    records.push({ op: OPS.UPSERT, node, parentId: parent });
    this.intern(id);
    if (!wasEmitted || oldParent !== parent) {
      if (wasEmitted) affectedParents.add(oldParent);
      affectedParents.add(parent);
      appendTo(arrivals, parent, id);
      this.parentOf.set(id, parent);
      if (!wasEmitted) this.emitUninternedEffectiveDescendants(id, records, arrivals, affectedParents);
    } else {
      affectedParents.add(parent);
    }
  }

  /**
   * DFS sweep under a freshly-arrived node, emitting every not-yet-interned
   * EFFECTIVE descendant (reads `getEffectiveChildEntries` so hides / ghost
   * children are honored). The overlay mirror of `emitUninternedDescendants`.
   */
  private emitUninternedEffectiveDescendants(
    parentId: string,
    records: RecordV2[],
    arrivals: Map<string | null, string[]>,
    affectedParents: Set<string | null>,
  ): void {
    for (const entry of this.localScene.getEffectiveChildEntries(parentId)) {
      if (!this.interned.has(entry.id)) {
        records.push({ op: OPS.UPSERT, node: entry.node, parentId });
        this.intern(entry.id);
        this.parentOf.set(entry.id, parentId);
        appendTo(arrivals, parentId, entry.id);
        affectedParents.add(parentId);
      }
      this.emitUninternedEffectiveDescendants(entry.id, records, arrivals, affectedParents);
    }
  }

  /**
   * REORDER reconcile against the EFFECTIVE child order (the merged view), used
   * by the overlay diff. Mirrors `reconcileChildOrder` but reads the actual
   * order from `getEffectiveChildEntries` (which applies ghost / reparent /
   * reorder / hide) instead of the committed `getChildIds`.
   */
  private reconcileEffectiveChildOrder(
    parent: string | null,
    arrived: readonly string[] | undefined,
    records: RecordV2[],
  ): void {
    if (parent !== null && !this.interned.has(parent)) {
      this.childOrder.delete(parent);
      return;
    }

    const actual = this.localScene
      .getEffectiveChildEntries(parent)
      .map((e) => e.id)
      .filter((id) => this.interned.has(id) && this.parentOf.get(id) === parent);

    const cached = this.childOrder.get(parent) ?? [];
    const predicted = cached.filter((id) => this.interned.has(id) && this.parentOf.get(id) === parent);
    const predictedSet = new Set(predicted);
    for (const id of arrived ?? []) {
      if (!predictedSet.has(id)) {
        predicted.push(id);
        predictedSet.add(id);
      }
    }

    if (!arraysEqual(actual, predicted)) {
      records.push({
        op: OPS.REORDER,
        parent: parent === null ? 0 : this.intern(parent),
        childIds: actual.map((id) => this.intern(id)),
      });
    }
    this.childOrder.set(parent, actual);
  }

  /**
   * REORDER RULE. Predict the order the Rust mirror holds after this batch's
   * UPSERT/REMOVE records: (old cached list − departed ids) + newly-arrived
   * ids APPENDED AT THE END (the pool's upsert appends). If the graph's actual
   * child order differs, emit a REORDER with the FULL ordered list — this
   * covers pure reorders AND insert/move at an index mid-list. Either way the
   * cache is updated to the actual order (post-REORDER the mirror holds it;
   * without one, predicted === actual).
   */
  private reconcileChildOrder(
    parent: string | null,
    arrived: readonly string[] | undefined,
    records: RecordV2[],
  ): void {
    if (parent !== null && !this.interned.has(parent)) {
      // Parent retired (or never emitted) this batch — its own REMOVE cascades
      // the children on the reader side; nothing to reorder.
      this.childOrder.delete(parent);
      return;
    }

    const childIds = parent === null ? this.graph.getRootIds() : this.graph.getChildIds(parent);
    const actual = childIds.filter((id) => this.interned.has(id) && this.parentOf.get(id) === parent);

    const cached = this.childOrder.get(parent) ?? [];
    const predicted = cached.filter((id) => this.interned.has(id) && this.parentOf.get(id) === parent);
    const predictedSet = new Set(predicted); // membership checks; `predicted` keeps the order
    for (const id of arrived ?? []) {
      if (!predictedSet.has(id)) {
        predicted.push(id);
        predictedSet.add(id);
      }
    }

    if (!arraysEqual(actual, predicted)) {
      records.push({
        op: OPS.REORDER,
        parent: parent === null ? 0 : this.intern(parent),
        childIds: actual.map((id) => this.intern(id)),
      });
    }
    this.childOrder.set(parent, actual);
  }

  /**
   * DFS sweep under a freshly-arrived node (parents before children, children
   * in `getChildIds` order — `getDescendants` is not used so text subtrees can
   * be pruned wholesale, mirroring the bulk visit). Every serializable,
   * not-yet-interned descendant is emitted as an UPSERT and recorded as an
   * arrival under its parent so `reconcileChildOrder` absorbs it like any
   * other arrival.
   */
  private emitUninternedDescendants(
    parentId: string,
    records: RecordV2[],
    arrivals: Map<string | null, string[]>,
    affectedParents: Set<string | null>,
  ): void {
    for (const childId of this.graph.getChildIds(parentId)) {
      const child = this.graph.getNode(childId);
      if (child === undefined) continue;
      if (!this.interned.has(childId)) {
        records.push({ op: OPS.UPSERT, node: child, parentId });
        this.intern(childId);
        this.parentOf.set(childId, parentId);
        appendTo(arrivals, parentId, childId);
        affectedParents.add(parentId);
      }
      this.emitUninternedDescendants(childId, records, arrivals, affectedParents);
    }
  }

  /** Whether the overlay currently diverges the merged view from the graph. */
  private overlayActive(): boolean {
    return !this.localScene.isEmpty();
  }

  /** Recursively retire a removed subtree's intern entries + order mirror. */
  private retireSubtree(nodeId: string): void {
    const children = this.childOrder.get(nodeId);
    if (children !== undefined) {
      for (const childId of [...children]) this.retireSubtree(childId);
    }
    this.childOrder.delete(nodeId);
    this.interned.delete(nodeId);
    this.parentOf.delete(nodeId);
  }

  /**
   * Whether the node is inside the serializable v2 scene. Every NodeType now
   * maps to a wire kind (text became kind 10 in phase 5), so all nodes are
   * serializable. Kept as a single named predicate so the incremental path's
   * "left the serializable scene → REMOVE" branch reads intentionally rather
   * than inlining `true`; a future non-serializable kind only changes here.
   */
  private isSerializable(_node: BaseNode): boolean {
    return true;
  }

  /**
   * Collect the node's wire sections (fixed order: fills, strokes, effects,
   * points, path, image, text, componentProps — each present iff
   * non-empty/applicable) and their sectionMask.
   *
   * COMPONENT PROPS (B.1a): an INSTANCE serializes as bare CORE for its variant
   * snapshot PLUS a componentProps section carrying its `componentProperties`
   * VALUES (so the render walk can resolve per-instance overrides). A
   * NON-instance variant-child that binds `componentPropertyReferences`
   * additionally emits a componentProps section carrying its 3 ref def-ids. The
   * reader dispatches the two on `Kind::Instance`.
   */
  private sectionsOf(node: BaseNode): NodeSections {
    const sections: NodeSections = { mask: 0 };
    if (node.components.instance !== undefined) {
      // Instance: bare CORE (variant snapshot) + a componentProps section carrying
      // its `componentPropertyReferences` PREFIX (CP-E — a NESTED instance binds
      // its `mainComponent` to an outer's INSTANCE_SWAP def; an outer instance has
      // none) FOLLOWED BY its `componentProperties` values.
      const props = node.components.componentProperties;
      const refs = node.components.componentPropertyRefs;
      const values = this.flattenInstanceComponentProps(node, props?.values ?? {});
      const hasRefs =
        refs !== undefined &&
        (refs.visible !== undefined || refs.characters !== undefined || refs.mainComponent !== undefined);
      if (values.length > 0 || hasRefs) {
        sections.componentProps = {
          role: 'instance',
          visible: refs?.visible !== undefined ? this.componentPropDefIdFor(refs.visible) : 0,
          characters: refs?.characters !== undefined ? this.componentPropDefIdFor(refs.characters) : 0,
          mainComponent: refs?.mainComponent !== undefined ? this.componentPropDefIdFor(refs.mainComponent) : 0,
          values,
        };
        sections.mask |= SECTION_BITS.componentProps;
      }
      return sections;
    }

    const fills = node.components.fills?.fills;
    if (fills !== undefined && fills.length > 0) {
      sections.fills = fills;
      sections.mask |= SECTION_BITS.fills;
    }
    const strokes = node.components.strokes?.strokes;
    if (strokes !== undefined && strokes.length > 0) {
      sections.strokes = strokes.map((stroke) => ({
        stroke,
        borderContour: this.borderContourFor(node, stroke),
      }));
      sections.mask |= SECTION_BITS.strokes;
    }
    const effects = node.components.effects?.effects;
    if (effects !== undefined && effects.length > 0) {
      sections.effects = effects;
      sections.mask |= SECTION_BITS.effects;
    }
    const points = node.components.points;
    if (points !== undefined && points.points.length > 0) {
      sections.points = points;
      sections.arrowheads = node.components.arrowheads;
      sections.mask |= SECTION_BITS.points;
    }
    const path = node.components.path;
    if (path !== undefined && path.subPaths.length > 0) {
      sections.path = path;
      sections.mask |= SECTION_BITS.path;
    } else if (node.components.radialShape !== undefined) {
      // Polygon / star: the contour is DERIVED (never stored) from the node's
      // `radialShape` params + transform box + scalar corner radius/smoothing.
      // Transport it through the SAME path section so the Rust reader tessellates
      // the ONE engine-canonical contour — `nodeToSubPaths` is the exact function
      // the engine's hit-test + SVG export use, so all three trace the same outline
      // (no re-derivation on either side). Fill rule is nonzero (a simple contour).
      const subPaths = nodeToSubPaths(node);
      if (subPaths.length > 0) {
        sections.path = { fillRule: 'nonzero', subPaths };
        sections.mask |= SECTION_BITS.path;
      }
    }
    const image = node.components.image;
    if (image !== undefined) {
      sections.image = image;
      sections.mask |= SECTION_BITS.image;
    }
    const text = node.components.text;
    if (text !== undefined) {
      sections.text = flattenTextDoc(text, (family, weight, italic) => this.fontIdFor(family, weight, italic));
      sections.mask |= SECTION_BITS.text;
    }
    // B.1a — a variant-child that binds its visibility / text / nested-instance to
    // a component property emits its `componentPropertyReferences` (interned
    // def-ids). Emitted iff at least one slot is bound (an all-unbound refs
    // component would just decode to `None`).
    const refs = node.components.componentPropertyRefs;
    if (
      refs !== undefined &&
      (refs.visible !== undefined || refs.characters !== undefined || refs.mainComponent !== undefined)
    ) {
      sections.componentProps = {
        role: 'refs',
        visible: refs.visible !== undefined ? this.componentPropDefIdFor(refs.visible) : 0,
        characters: refs.characters !== undefined ? this.componentPropDefIdFor(refs.characters) : 0,
        mainComponent: refs.mainComponent !== undefined ? this.componentPropDefIdFor(refs.mainComponent) : 0,
      };
      sections.mask |= SECTION_BITS.componentProps;
    }
    return sections;
  }

  /**
   * The `[outer, inner]` border contour to transport for a per-side stroke, or
   * `undefined` for a uniform weight (the reader Skia-strokes the scalar width) —
   * or a non-rect node (per-side stroke is rect-only, matching the engine's
   * `supportsPerSideStroke` gate). Derived from the SAME engine `borderRegion` the
   * hit-test + SVG export use, so render / selection / export can't drift. An
   * all-zero per-side weight paints nothing → `undefined` (scalar-width path).
   */
  private borderContourFor(node: BaseNode, stroke: Stroke): SubPath[] | undefined {
    if (stroke.weight.kind !== 'per-side') return undefined;
    if (getGeometryConfig(node).primitive !== 'rect') return undefined;
    const t = node.components.transform;
    const [tl, tr, br, bl] = normalizeCornerRadius(node.components.cornerRadius);
    const radii: RectCornerRadii = { tl, tr, br, bl };
    const contour = borderRegion({ width: t.width, height: t.height }, radii, stroke.weight, stroke.position);
    return contour.length > 0 ? contour : undefined;
  }

  /** Exact byte size of a node's variable sections (two-pass sizing). */
  private measureSections(s: NodeSections): number {
    let size = 0;
    if (s.fills !== undefined) size += 2 + s.fills.reduce((n, f) => n + measureFill(f), 0);
    if (s.strokes !== undefined) size += 2 + s.strokes.reduce((n, st) => n + measureStroke(st), 0);
    if (s.effects !== undefined) size += 2 + s.effects.reduce((n, e) => n + measureEffect(e), 0);
    if (s.points !== undefined) size += measurePoints(s.points);
    if (s.path !== undefined) size += measurePath(s.path);
    if (s.image !== undefined) size += measureImageRef(s.image);
    if (s.text !== undefined) size += measureText(s.text);
    if (s.componentProps !== undefined) size += measureComponentProps(s.componentProps);
    return size;
  }

  /** Write the sections in the FIXED wire order; returns the new offset. */
  private writeSections(view: DataView, off: number, s: NodeSections): number {
    if (s.fills !== undefined) {
      view.setUint16(off, assertU16Count(s.fills.length, 'fill'), true);
      off += 2;
      for (const fill of s.fills) off = encodeFill(view, off, fill);
    }
    if (s.strokes !== undefined) {
      view.setUint16(off, assertU16Count(s.strokes.length, 'stroke'), true);
      off += 2;
      for (const item of s.strokes) off = encodeStroke(view, off, item);
    }
    if (s.effects !== undefined) {
      view.setUint16(off, assertU16Count(s.effects.length, 'effect'), true);
      off += 2;
      for (const effect of s.effects) off = encodeEffect(view, off, effect);
    }
    if (s.points !== undefined) off = encodePoints(view, off, s.points, s.arrowheads);
    if (s.path !== undefined) off = encodePath(view, off, s.path);
    if (s.image !== undefined) {
      off = encodeImageRef(view, off, this.assetIdFor(s.image.src), s.image);
    }
    if (s.text !== undefined) off = encodeText(view, off, s.text);
    if (s.componentProps !== undefined) off = encodeComponentProps(view, off, s.componentProps);
    return off;
  }

  /**
   * The CORE `_reserved` value for an instance's `activeVariantId` (C.7). The
   * variant frame lives elsewhere in the tree (inside its componentSet) and is
   * emitted as its own record; this returns its interned u32 so the Rust mirror
   * can find that subtree and snapshot it.
   *
   * VISIT-ORDER INDEPENDENCE: the variant may be serialized AFTER the instance
   * (the componentSet subtree is visited in DFS order, which can land either
   * side of the instance). The forward-parent-reference contract already lets
   * the reader tolerate an id referenced before its own UPSERT, so interning
   * the variant HERE is safe — it assigns the same stable u32 the variant's own
   * record will carry. A missing or non-serializable variant (deleted, or under
   * a text ancestor) returns 0 → the reader paints nothing (no phantom intern of
   * a node that never gets a record).
   */
  private variantRef(variantId: string): number {
    const node = this.graph.getNode(variantId);
    if (node === undefined || !this.isSerializable(node)) return 0;
    return this.intern(variantId);
  }

  /**
   * Intern an image src, assigning a fresh monotonic asset id on first sight.
   * On first sight ALSO kicks off the asset's byte load (fire-and-forget,
   * coalesced + idempotent in the registry) so the bytes land on the SEPARATE
   * asset channel — the wire carries only this id. The engine's `installAssetPush`
   * forwards the registered bytes under `resolveAssetId(src)` (== this id), and
   * re-paints off the placeholder when they arrive. Standalone callers (tests)
   * that never wire the push simply never have a registered asset — the load is
   * best-effort and never throws into the serialize path.
   */
  private assetIdFor(src: string): number {
    const existing = this.assetIds.get(src);
    if (existing !== undefined) return existing;
    const id = this.nextAssetId++;
    this.assetIds.set(src, id);
    void ensureAssetLoaded(src);
    return id;
  }

  /**
   * Intern a `{family,weight,italic}` font tuple, assigning a fresh monotonic
   * fontId on first sight. Like `assetIdFor`, NOT reset by a bulk — font
   * identity (what `register_font` keys on) outlives the node id space.
   */
  private fontIdFor(family: string, weight: number, italic: boolean): number {
    const key = `${family}|${weight}|${italic ? 1 : 0}`;
    const existing = this.fontIds.get(key);
    if (existing !== undefined) return existing;
    const id = this.nextFontId++;
    this.fontIds.set(key, id);
    return id;
  }

  /**
   * Intern a component-property `def.id` string, assigning a fresh monotonic u32
   * on first sight (B.1a). Used for BOTH a child's `componentPropertyReferences`
   * and an instance's `componentProperties` value keys, so a `visible` ref and
   * the instance value it resolves against carry the SAME interned id on the
   * wire. Like `fontIdFor`, NOT reset by a bulk.
   */
  private componentPropDefIdFor(defId: string): number {
    const existing = this.componentPropDefIds.get(defId);
    if (existing !== undefined) return existing;
    const id = this.nextComponentPropDefId++;
    this.componentPropDefIds.set(defId, id);
    return id;
  }

  /**
   * Flatten an INSTANCE's `componentProperties.values` into the wire values
   * (def-ids interned, values kind-tagged by the DEF's type). Classification:
   * `boolean → bool` (B.1a visibility), an `instanceSwap` def's value → `ref`
   * (CP-E: the value is a target componentSet id; it's resolved to the target's
   * DEFAULT variant id and interned, so the Rust lens repoints the nested
   * instance directly to a variant it can paint), everything else `→ text` (CP-D
   * character content; variant-axis values ride along harmlessly — no child
   * references them, so they're excluded from `props_hash` and never resolved).
   * The def type comes from the instance's source set (`mainComponentId`).
   */
  private flattenInstanceComponentProps(
    instance: BaseNode,
    values: Record<string, string | boolean>,
  ): { defId: number; value: FlatPropValue }[] {
    const defs = this.instanceDefs(instance);
    const defTypes = new Map(defs.map((def) => [def.id, def.type]));
    const effectiveValues: Record<string, string | boolean> = {};
    for (const def of defs) effectiveValues[def.id] = def.defaultValue;
    Object.assign(effectiveValues, values);
    const out: { defId: number; value: FlatPropValue }[] = [];
    for (const [defId, value] of Object.entries(effectiveValues)) {
      let flat: FlatPropValue;
      if (typeof value === 'boolean') {
        flat = { kind: 'bool', value };
      } else if (defTypes.get(defId) === 'instanceSwap') {
        flat = { kind: 'ref', target: this.swapTargetVariantRef(value) };
      } else {
        flat = { kind: 'text', text: value };
      }
      out.push({ defId: this.componentPropDefIdFor(defId), value: flat });
    }
    return out;
  }

  /**
   * `def.id → type` for an instance's source-set property defs (CP-E — used to
   * encode an instanceSwap value as a `ref` rather than `text`). Empty when the
   * source set / its defs aren't resolvable (a dangling instance) — every value
   * then falls back to `bool`/`text` by JS type, never crashing the serialize path.
   */
  private instanceDefs(instance: BaseNode): ComponentPropertyDef[] {
    const setId = instance.components.instance?.mainComponentId;
    const set = setId !== undefined ? this.graph.getNode(setId) : undefined;
    const defs =
      set !== undefined && hasComponent(set, 'componentPropertyDefs')
        ? set.components.componentPropertyDefs.definitions
        : [];
    return defs;
  }

  /**
   * Resolve an instanceSwap value (a TARGET componentSet id) to the interned id
   * of that set's DEFAULT variant — the swap target the Rust lens repoints to.
   * The engine owns "default variant of a set", so it's resolved HERE (exactly as
   * an instance's own `activeVariantId` is), keeping render-core read-only.
   * Returns `0` for an unresolvable target (missing set / non-set / no
   * serializable default variant) → the lens keeps the nested instance's own
   * variant (never-silent, no crash).
   */
  private swapTargetVariantRef(targetSetId: string): number {
    const set = this.graph.getNode(targetSetId);
    if (set !== undefined && hasComponent(set, 'componentSet')) {
      return this.variantRef(set.components.componentSet.defaultVariantId);
    }
    return 0;
  }

  /**
   * Write the fixed 64 B CORE block. Pads/_reserved stay zero (fresh buffer).
   * `parentId` is the EFFECTIVE parent the record was visited under — never
   * `node.parentId` (a LocalScene-reparented real node keeps its committed
   * parent on the node object).
   */
  private writeCore(view: DataView, off: number, node: BaseNode, parentId: string | null, sectionMask: number): void {
    // C.7 — instance kind override (parity: InstanceRenderer.ts). An instance is
    // a `frame`-typed node carrying the `instance` component; on the wire it is
    // its OWN kind (11), so the Rust mirror snapshots its variant subtree to an
    // offscreen surface instead of painting the bare frame body. `activeVariantId`
    // rides in the CORE `_reserved` u32 (interned like any node id; 0 when the
    // variant isn't in the serializable scene — the reader paints nothing).
    const instance = node.components.instance;
    const kind = instance !== undefined ? KINDS_V2.instance : KINDS_V2[node.type];
    const t = node.components.transform;
    const a = node.components.appearance;

    view.setUint32(off + CORE_OFFSETS.id, this.intern(node.id), true);
    view.setUint32(
      off + CORE_OFFSETS.parent,
      parentId !== null ? this.intern(parentId) : 0, // root / null parent → reserved 0
      true,
    );
    view.setUint8(off + CORE_OFFSETS.kind, kind);
    if (instance !== undefined) {
      view.setUint32(off + CORE_OFFSETS._reserved, this.variantRef(instance.activeVariantId), true);
    }

    let flags = 0;
    if (a.visible) flags |= CORE_FLAGS.VISIBLE;
    if (node.components.children?.clipContent) flags |= CORE_FLAGS.CLIP_CONTENT;
    if (t.flipHorizontal) flags |= CORE_FLAGS.FLIP_HORIZONTAL;
    view.setUint8(off + CORE_OFFSETS.flags, flags);

    view.setUint8(off + CORE_OFFSETS.blendMode, coreBlendMode(kind, a.blendMode));
    view.setFloat32(off + CORE_OFFSETS.x, t.x, true);
    view.setFloat32(off + CORE_OFFSETS.y, t.y, true);
    view.setFloat32(off + CORE_OFFSETS.w, t.width, true);
    view.setFloat32(off + CORE_OFFSETS.h, t.height, true);
    view.setFloat32(off + CORE_OFFSETS.rotation, t.rotation, true);
    view.setFloat32(off + CORE_OFFSETS.opacity, a.opacity, true);

    const corner = normalizeCornerRadius(node.components.cornerRadius);
    view.setFloat32(off + CORE_OFFSETS.cornerRadius, corner[0], true);
    view.setFloat32(off + CORE_OFFSETS.cornerRadius + 4, corner[1], true);
    view.setFloat32(off + CORE_OFFSETS.cornerRadius + 8, corner[2], true);
    view.setFloat32(off + CORE_OFFSETS.cornerRadius + 12, corner[3], true);
    view.setFloat32(off + CORE_OFFSETS.cornerSmoothing, node.components.cornerSmoothing?.cornerSmoothing ?? 0, true);
    view.setUint16(off + CORE_OFFSETS.sectionMask, sectionMask, true);
  }

  /** Two-pass encode: measure every record's body, then exact-size write. */
  private encode(records: readonly RecordV2[], headerFlags: number): ArrayBuffer {
    const plans: RecordPlan[] = records.map((record) => {
      if (record.op === OPS.UPSERT) {
        const sections = this.sectionsOf(record.node);
        return {
          record,
          sections,
          bodyLen: UPSERT_CORE_SIZE + this.measureSections(sections),
        };
      }
      if (record.op === OPS.REMOVE) return { record, bodyLen: REMOVE_SIZE };
      return {
        record,
        bodyLen: REORDER_BODY_HEADER_SIZE + REORDER_CHILD_ID_SIZE * record.childIds.length,
      };
    });

    const total = plans.reduce((n, p) => n + RECORD_TAG_V2_SIZE + p.bodyLen, HEADER_SIZE);
    const buf = new ArrayBuffer(total);
    const view = new DataView(buf);
    writeHeaderV2(view, records.length, headerFlags);

    let off = HEADER_SIZE;
    for (const plan of plans) {
      // Record tag: op u8 + pad u8x3 + bodyLen u32.
      view.setUint8(off, plan.record.op);
      view.setUint32(off + 4, plan.bodyLen, true);
      const bodyOff = off + RECORD_TAG_V2_SIZE;

      if (plan.record.op === OPS.UPSERT && plan.sections !== undefined) {
        this.writeCore(view, bodyOff, plan.record.node, plan.record.parentId, plan.sections.mask);
        const end = this.writeSections(view, bodyOff + UPSERT_CORE_SIZE, plan.sections);
        // Measure/write drift assertion (kept in production): a measure* twin
        // disagreeing with its encode* would silently desync every subsequent
        // record for the Rust reader — fail loudly at the source instead.
        if (end !== bodyOff + plan.bodyLen) {
          throw new Error(
            `DeltaSerializerV2: measured bodyLen ${plan.bodyLen} but wrote ` +
              `${end - bodyOff} bytes (drift ${end - (bodyOff + plan.bodyLen)}) ` +
              `for node ${plan.record.node.id} (${plan.record.node.type})`,
          );
        }
      } else if (plan.record.op === OPS.REMOVE) {
        view.setUint32(bodyOff, plan.record.removeId, true);
      } else if (plan.record.op === OPS.REORDER) {
        view.setUint32(bodyOff, plan.record.parent, true);
        view.setUint32(bodyOff + 4, plan.record.childIds.length, true);
        plan.record.childIds.forEach((childId, i) => {
          view.setUint32(bodyOff + REORDER_BODY_HEADER_SIZE + i * REORDER_CHILD_ID_SIZE, childId, true);
        });
      }
      off = bodyOff + plan.bodyLen;
    }
    return buf;
  }
}

type RecordV2 =
  | { op: typeof OPS.UPSERT; node: BaseNode; parentId: string | null }
  | { op: typeof OPS.REMOVE; removeId: number }
  | { op: typeof OPS.REORDER; parent: number; childIds: readonly number[] };

/**
 * What the overlay diff last emitted for one overlay-affected id: its effective
 * parent + a content key. Two consecutive frames whose `(parent, key)` match
 * mean the entry is unchanged and is skipped (no UPSERT). `key === HIDDEN_KEY`
 * marks an id whose effective node is undefined (hidden).
 */
interface OverlayEmitState {
  readonly parent: string | null;
  readonly key: string;
}

/** Content-key sentinel for a hidden id (effective node is undefined). */
const HIDDEN_KEY = '\u0000hidden';

/**
 * A cheap content key for an effective node — the change detector for the
 * overlay diff. A drag-preview override mutates `transform` each frame, so the
 * key must reflect the full component bag. `JSON.stringify` over the components
 * is correct (deep) and bounded by the node's own size; it never walks the
 * committed scene. Equal keys ⇒ identical serialized output, so the diff
 * skipping an unchanged entry can't diverge from the bulk reference.
 *
 * Text components carry a `Y.XmlFragment` (`doc`) that JSON-stringifies to an
 * opaque/cyclic value — for those we fall back to ALWAYS-changed (a fresh key
 * each call) so a text override is never wrongly skipped. Text overrides in a
 * drag preview don't occur today; this just keeps the key total.
 */
function overlayContentKey(node: BaseNode): string {
  if (node.components.text !== undefined) {
    return `\u0000text:${node.id}:${overlayKeyCounter++}`;
  }
  try {
    return JSON.stringify(node.components);
  } catch {
    return `\u0000nonjson:${node.id}:${overlayKeyCounter++}`;
  }
}

/** Monotonic counter backing the always-changed content-key fallback. */
let overlayKeyCounter = 1;

interface RecordPlan {
  record: RecordV2;
  bodyLen: number;
  sections?: NodeSections;
}

/** The variable sections present on one node, plus their sectionMask. */
interface NodeSections {
  mask: number;
  fills?: readonly Fill[];
  strokes?: readonly StrokeWireItem[];
  effects?: readonly Effect[];
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  path?: PathComponent;
  image?: ImageComponent;
  text?: FlatTextDoc;
  /** B.1a — instance `componentProperties` values OR a child's ref def-ids. */
  componentProps?: FlatComponentProps;
}

/** Write the 12 B header at offset 0. Little-endian. */
function writeHeaderV2(view: DataView, count: number, flags: number): void {
  DELTA_MAGIC_BYTES.forEach((byte, i) => view.setUint8(i, byte));
  view.setUint16(4, DELTA_V2_VERSION, true);
  view.setUint32(6, count, true);
  view.setUint16(10, flags, true);
}

/**
 * Wire kinds that are CONTAINERS — every {@link NodeType} whose typeConfig
 * `parenting.acceptsChildren` is `true`, mapped to its {@link KINDS_V2} wire
 * number. DERIVED once at module load from the engine's authoritative
 * `NODE_TYPES` list + the `getParentingConfigByType` accessor — NOT a
 * hand-maintained list — so a new container type is picked up automatically and
 * ONLY types that genuinely carry that config can ever appear here (`instance`,
 * a read-only wire kind that is not a `NodeType`, can never slip in). Membership
 * is O(1) at serialize time.
 */
export const CONTAINER_WIRE_KINDS: ReadonlySet<number> = new Set(
  NODE_TYPES.filter((type) => getParentingConfigByType(type).acceptsChildren).map((type) => KINDS_V2[type]),
);

/**
 * CORE blend byte. A CONTAINER kind (see {@link CONTAINER_WIRE_KINDS}) with
 * `'normal'` maps to 0 (`pass-through` — the D4 mapping: a "normal" container
 * does not flatten its children into an isolated group). Everything else maps
 * through `BLEND_MODES` (`normal` → 1).
 */
export function coreBlendMode(kind: number, blendMode: BlendMode): number {
  if (blendMode === 'normal' && CONTAINER_WIRE_KINDS.has(kind)) {
    return BLEND_MODES['pass-through'];
  }
  return BLEND_MODES[blendMode];
}

/** Normalize the corner radius (scalar or 4-tuple) to a [tl, tr, br, bl] tuple. */
function normalizeCornerRadius(corner: NodeComponents['cornerRadius']): readonly [number, number, number, number] {
  if (corner === undefined) return [0, 0, 0, 0];
  const cr = corner.cornerRadius;
  if (typeof cr === 'number') return [cr, cr, cr, cr];
  return cr;
}

/** Append `value` to the array at `key`, creating the array on first use. */
function appendTo<K>(map: Map<K, string[]>, key: K, value: string): void {
  const list = map.get(key);
  if (list !== undefined) list.push(value);
  else map.set(key, [value]);
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
