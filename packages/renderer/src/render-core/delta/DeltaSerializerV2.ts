import type { LocalScene, SceneGraph } from '@repo/engine/scene';
import { getParentingConfigByType, NODE_TYPES } from '@repo/engine/nodes';
import type { BlendMode } from '@repo/paint';
import {
  KINDS_V2,
  BLEND_MODES,
  OPS,
  HEADER_FLAGS,
} from '../generated/deltaLayoutV2';
import { mergedEntries } from '../preview/mergeLocalScene';
import { DeltaWireRegistry, appendTo, arraysEqual } from './deltaWireRegistry';
import { isSerializable } from './collectNodeSections';
import {
  encodeRecords,
  type EncodeContext,
  type RecordV2,
} from './encodeDeltaBuffer';
import {
  overlayActive,
  serializeOverlayIncremental,
  snapshotOverlayEmit,
  type OverlayEmitState,
} from './serializeOverlayDelta';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

/**
 * The TypeScript writer for the render-core v2 delta boundary.
 *
 * Reads the MERGED scene — the committed {@link SceneGraph} with the
 * {@link LocalScene} overlay applied (ghosts, hides, overrides, reparents,
 * reorders) — and produces compact binary delta `ArrayBuffer`s the Rust render
 * core applies to its scene mirror. Wire scope: every node type, with
 * multi-paint fills/strokes, effects, points, paths, image asset references,
 * and text docs (paragraphs + spans + a trailing UTF-8 blob) as
 * variable-length sections after the fixed schema-generated CORE block.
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
 *
 * The wire mechanics are split into siblings: the id space + intern helpers
 * live in `deltaWireRegistry.ts`, per-node section collection in
 * `collectNodeSections.ts`, the two-pass buffer writer in `encodeDeltaBuffer.ts`,
 * and the O(overlay) diff path in `serializeOverlayDelta.ts`. This class is the
 * thin composition shell that owns the cross-frame state and dispatches.
 */
export class DeltaSerializerV2 {
  private readonly debugId = devTraceId('delta-serializer');
  private readonly graph: SceneGraph;
  private readonly localScene: LocalScene;

  /** The wire id space + structure mirror (intern tables + child-order mirror). */
  private readonly registry = new DeltaWireRegistry();

  /** Current ids of nodes that own component-property definitions. Remembered
   * across incrementals so definition removal is detectable without an O(N)
   * scan on every ordinary node edit. */
  private readonly componentDefOwnerIds = new Set<string>();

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
    this.unsubscribeOverlay = localScene.subscribe((change) => {
      devTrace('delta-serializer.overlay-change', () => ({
        serializerId: this.debugId,
        revision: change.revision,
        kind: change.kind,
        affectedIds: change.affectedIds,
        overlaySize: localScene.size(),
      }));
    });
    devTrace('delta-serializer.created', () => ({
      serializerId: this.debugId,
      graph: devTraceObjectId(graph, 'graph'),
      localScene: devTraceObjectId(localScene, 'local-scene'),
    }));
  }

  /**
   * Release the LocalScene subscription. MUST be called when the serializer is
   * retired (e.g. a page switch constructs a new serializer for a new graph
   * against the SAME long-lived LocalScene — without this, the dead closure
   * pins the serializer + its old SceneGraph in the overlay's subscriber set).
   */
  dispose(): void {
    devTrace('delta-serializer.disposed', () => ({
      serializerId: this.debugId,
    }));
    this.unsubscribeOverlay();
  }

  /**
   * Returns the interned u32 for a live node id, or `undefined` when the id
   * isn't interned (never seen, or retired by a REMOVE).
   */
  internedId(nodeId: string): number | undefined {
    return this.registry.internedId(nodeId);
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
    return this.registry.fontIdFor(family, weight, italic);
  }

  /**
   * Resolve the physical face id for a font binary while keeping the span's
   * logical family id unchanged. Canonical binaries reuse the family id;
   * unicode-subset binaries receive stable, distinct ids.
   */
  resolveFontFaceId(
    family: string,
    weight: number,
    italic: boolean,
    subsetTag?: string,
  ): number {
    return this.registry.fontFaceIdFor(family, weight, italic, subsetTag);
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
    return this.registry.assetIdFor(src);
  }

  /** The encode context threaded into the two-pass buffer writer. */
  private encodeCtx(): EncodeContext {
    return { registry: this.registry, graph: this.graph, coreBlendMode };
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
    this.registry.resetIdSpace();
    this.componentDefOwnerIds.clear();
    // A bulk re-establishes the merged scene wholesale. Snapshot the overlay's
    // current contribution so the next incremental diffs against THIS bulk's
    // state (not a stale prior frame) — and record whether the bulk emitted an
    // active overlay so the clear transition fires exactly once.
    this.overlayPrev = snapshotOverlayEmit(this.localScene);
    this.overlayWasActive = overlayActive(this.localScene);

    // Every node type maps to a wire kind (text is kind 10 since phase 5), so
    // `mergedEntries` (parents-before-children, effective sibling order) is
    // emitted as-is — that order DEFINES the mirror's bulk z-order.
    const records: RecordV2[] = [];
    for (const { node, parentId } of mergedEntries(this.localScene)) {
      records.push({ op: OPS.UPSERT, node, parentId });
      this.registry.intern(node.id);
      this.registry.parentOf.set(node.id, parentId);
      appendTo(this.registry.childOrder, parentId, node.id);
      if (node.components.componentPropertyDefs !== undefined) {
        this.componentDefOwnerIds.add(node.id);
      }
    }

    // Drain the dirty accumulators — a bulk re-establishes everything, so any
    // pending incremental state is stale. Touched FIRST (drain-order contract:
    // getRecentChangedNodeIds clears the touched accumulator as a side effect).
    void this.graph.getRecentTouchedComponents();
    void this.graph.getRecentChangedNodeIds();

    const buffer = encodeRecords(records, HEADER_FLAGS.BULK, this.encodeCtx());
    devTrace('delta-serializer.bulk', () => ({
      serializerId: this.debugId,
      recordCount: records.length,
      nodeIds: records
        .filter(
          (record): record is Extract<RecordV2, { op: typeof OPS.UPSERT }> =>
            record.op === OPS.UPSERT,
        )
        .map((record) => record.node.id),
      overlayActive: this.overlayWasActive,
      byteLength: buffer.byteLength,
    }));
    return buffer;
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
   * serializer runs behind `RenderCoreCanvasEngine`, the tracker's `poll()`
   * ALREADY drained the graph
   * before this serialize, so a second pull here would come back EMPTY and the
   * delta would silently drop every committed edit (the text-edit-no-repaint
   * bug). Callers that own the drain pass the tracker's already-flushed node-id
   * set in `changedIds`; this serializer then consumes THAT set and does NOT
   * touch the graph accumulators. Standalone callers (the integration spike,
   * tests) omit the arg and the serializer pulls + drains the graph itself — the
   * single-consumer case where competing for the drain is correct.
   */
  serializeIncremental(changedIds?: ReadonlySet<string>): ArrayBuffer {
    if (overlayActive(this.localScene) || this.overlayWasActive) {
      const committedChanged = this.withDependentInstances(
        changedIds ?? this.drainGraphChanges(),
      );
      const result = serializeOverlayIncremental({
        registry: this.registry,
        graph: this.graph,
        localScene: this.localScene,
        overlayPrev: this.overlayPrev,
        committedChanged,
        coreBlendMode,
      });
      this.overlayPrev = result.overlayPrev;
      this.overlayWasActive = result.overlayWasActive;
      devTrace('delta-serializer.overlay-incremental', () => ({
        serializerId: this.debugId,
        committedChanged: [...committedChanged],
        overlayIds: [...this.overlayPrev.keys()],
        overlayWasActive: this.overlayWasActive,
        overlaySize: this.localScene.size(),
        byteLength: result.buffer.byteLength,
      }));
      return result.buffer;
    }

    const committedChanged = this.withDependentInstances(
      changedIds ?? this.drainGraphChanges(),
    );
    const buffer = this.serializeCommittedIncremental(committedChanged);
    if (committedChanged.size > 0) {
      devTrace('delta-serializer.committed-incremental', () => ({
        serializerId: this.debugId,
        changedIds: [...committedChanged],
        byteLength: buffer.byteLength,
      }));
    }
    return buffer;
  }

  /** A source-set definition/default edit changes every instance's effective
   * property values even though the instance Y.Map itself was untouched. */
  private withDependentInstances(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    const expandedForReinterning = this.withInstancesOfReinternedVariants(changedIds);
    const sourceSets = new Set<string>();
    for (const id of changedIds) {
      const wasOwner = this.componentDefOwnerIds.has(id);
      const isOwner =
        this.graph.getNode(id)?.components.componentPropertyDefs !== undefined;
      if (wasOwner || isOwner) sourceSets.add(id);
      if (isOwner) this.componentDefOwnerIds.add(id);
      else this.componentDefOwnerIds.delete(id);
    }
    if (sourceSets.size === 0) return expandedForReinterning;
    const expanded = new Set(expandedForReinterning);
    for (const node of this.graph.getAllNodes().values()) {
      const setId = node.components.instance?.mainComponentId;
      if (setId !== undefined && sourceSets.has(setId)) expanded.add(node.id);
    }
    return expanded;
  }

  /**
   * Re-emit every instance whose variant was assigned a NEW wire number.
   *
   * An instance carries its variant by that number. Interning is monotonic and a
   * REMOVE retires the entry, so a variant that comes back — an undone delete —
   * is a different number to the mirror while the untouched instances still hold
   * the old one and resolve to nothing. On screen the component reappears in the
   * layers panel and its instances stay blank until something unrelated forces
   * them to re-emit.
   *
   * Only a RETURN triggers the scene walk — a node interned for the first time
   * is nobody's stale reference — so an ordinary incremental never pays for it.
   */
  private withInstancesOfReinternedVariants(
    changedIds: ReadonlySet<string>,
  ): ReadonlySet<string> {
    // Read off the changed set itself, which is small, so the scene walk below
    // happens only when something actually returns.
    let returning: Set<string> | null = null;
    for (const id of changedIds) {
      if (this.registry.wasRetired(id)) (returning ??= new Set()).add(id);
    }
    if (returning === null) return changedIds;

    let expanded: Set<string> | null = null;
    for (const node of this.graph.getAllNodes().values()) {
      const variantId = node.components.instance?.activeVariantId;
      if (variantId === undefined || !returning.has(variantId)) continue;
      if (changedIds.has(node.id)) continue;
      expanded ??= new Set(changedIds);
      expanded.add(node.id);
    }
    return expanded ?? changedIds;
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
  private serializeCommittedIncremental(
    changedIds: ReadonlySet<string>,
  ): ArrayBuffer {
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
        if (!this.registry.isInterned(nodeId)) continue;
        const removeId = this.registry.internedId(nodeId);
        if (removeId === undefined) continue;
        affectedParents.add(this.registry.parentOf.get(nodeId) ?? null);
        records.push({ op: OPS.REMOVE, removeId });
        this.registry.retireSubtree(nodeId);
        continue;
      }

      if (!isSerializable(node)) {
        // Present but outside the serializable scene (text, or (re)parented
        // under a text ancestor). If it was ever emitted, leaving the
        // serializable scene IS a removal for the reader.
        const staleId = this.registry.internedId(nodeId);
        if (staleId !== undefined) {
          affectedParents.add(this.registry.parentOf.get(nodeId) ?? null);
          records.push({ op: OPS.REMOVE, removeId: staleId });
          this.registry.retireSubtree(nodeId);
        }
        continue;
      }

      const wasEmitted = this.registry.isInterned(nodeId);
      const oldParent = this.registry.parentOf.get(nodeId) ?? null;
      // Pass-through overlay (the gate above): effective parent == committed.
      records.push({ op: OPS.UPSERT, node, parentId: node.parentId });
      this.registry.intern(nodeId);
      const newParent = node.parentId;

      if (!wasEmitted || oldParent !== newParent) {
        // Brand-new id, or a reparent: the mirror's upsert APPENDS it at the
        // END of the new parent's child list.
        if (wasEmitted) affectedParents.add(oldParent);
        affectedParents.add(newParent);
        appendTo(arrivals, newParent, nodeId);
        this.registry.parentOf.set(nodeId, newParent);
        if (!wasEmitted) {
          // Fresh arrival to the serializable scene: a subtree moving BACK
          // from under a text ancestor surfaces only its root in changedIds
          // (the engine fires no per-descendant signal for a reparent), so its
          // previously-retired descendants must be re-emitted here or they
          // stay orphaned in the mirror until the next bulk.
          this.emitUninternedDescendants(
            nodeId,
            records,
            arrivals,
            affectedParents,
          );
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

    return encodeRecords(records, 0, this.encodeCtx());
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
    if (parent !== null && !this.registry.isInterned(parent)) {
      // Parent retired (or never emitted) this batch — its own REMOVE cascades
      // the children on the reader side; nothing to reorder.
      this.registry.childOrder.delete(parent);
      return;
    }

    const childIds =
      parent === null
        ? this.graph.getRootIds()
        : this.graph.getChildIds(parent);
    const actual = childIds.filter(
      (id) =>
        this.registry.isInterned(id) &&
        this.registry.parentOf.get(id) === parent,
    );

    const cached = this.registry.childOrder.get(parent) ?? [];
    const predicted = cached.filter(
      (id) =>
        this.registry.isInterned(id) &&
        this.registry.parentOf.get(id) === parent,
    );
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
        parent: parent === null ? 0 : this.registry.intern(parent),
        childIds: actual.map((id) => this.registry.intern(id)),
      });
    }
    this.registry.childOrder.set(parent, actual);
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
      if (!this.registry.isInterned(childId)) {
        records.push({ op: OPS.UPSERT, node: child, parentId });
        this.registry.intern(childId);
        this.registry.parentOf.set(childId, parentId);
        appendTo(arrivals, parentId, childId);
        affectedParents.add(parentId);
      }
      this.emitUninternedDescendants(
        childId,
        records,
        arrivals,
        affectedParents,
      );
    }
  }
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
  NODE_TYPES.filter(
    (type) => getParentingConfigByType(type).acceptsChildren,
  ).map((type) => KINDS_V2[type]),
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
