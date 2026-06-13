import type { LocalScene, SceneGraph } from '@repo/engine/scene';
import type {
  ArrowheadComponent,
  BaseNode,
  ImageComponent,
  NodeComponents,
  PathComponent,
  PointsComponent,
} from '@repo/engine/nodes';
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
  encodeEffect,
  encodeFill,
  encodeImageRef,
  encodePath,
  encodePoints,
  encodeStroke,
  encodeText,
  measureEffect,
  measureFill,
  measureImageRef,
  measurePath,
  measurePoints,
  measureStroke,
  measureText,
  type FlatTextDoc,
} from './encodeSections';
import { flattenTextDoc } from './flattenTextDoc';
import { mergedEntries } from './mergeLocalScene';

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
 * OVERLAY CONTRACT (deliberately simple — ghost diffing is phase 7): bulk
 * iterates `mergedEntries(localScene)` and serializes each entry under its
 * EFFECTIVE parent (`entry.parentId`, never `node.parentId` — a reparented
 * real node keeps its committed `parentId` field). Any LocalScene mutation
 * marks the serializer overlay-dirty; the next `serializeIncremental()` then
 * answers with a FULL RE-BULK, and incremental graph diffing only runs while
 * the overlay is pass-through (disabled or empty).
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
   * Set by the LocalScene subscription; consumed by `serializeIncremental`
   * (full re-bulk) and `serializeBulk` (a bulk re-establishes everything).
   */
  private overlayDirty = false;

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
   * Mirror of the child order the Rust pool holds, per emitted parent (`null`
   * key = root). Drives both the REORDER diff (see `reconcileChildOrder`) and
   * the recursive intern retirement on REMOVE (the engine's cascading
   * `removeNode` surfaces only the container's id, so descendants are walked
   * through this map — fixing v1's accepted intern leak).
   */
  private readonly childOrder = new Map<string | null, string[]>();

  /** Parent each emitted node was last serialized under (`null` = root). */
  private readonly parentOf = new Map<string, string | null>();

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
    this.unsubscribeOverlay = localScene.subscribe(() => {
      this.overlayDirty = true;
    });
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
    this.overlayDirty = false;

    // Every node type maps to a wire kind (text is kind 10 since phase 5), so
    // `mergedEntries` (parents-before-children, effective sibling order) is
    // emitted as-is — that order DEFINES the mirror's bulk z-order.
    const records: RecordV2[] = [];
    for (const { node, parentId } of mergedEntries(this.localScene)) {
      records.push({ op: OPS.UPSERT, node, parentId });
      this.intern(node.id);
      this.parentOf.set(node.id, parentId);
      appendTo(this.childOrder, parentId, node.id);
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
   * OVERLAY GATE: any LocalScene change since the last serialize — or an
   * overlay that is currently ACTIVE (enabled + non-empty, so the merged view
   * diverges from the committed graph) — answers with a FULL RE-BULK instead.
   * Incremental ghost/override diffing is phase 7; the graph diff below only
   * runs while the overlay is pass-through. COST: a BULK apply resets the Rust
   * pool, which invalidates the tile index + every cached tile EVERY FRAME for
   * the whole duration of an active overlay — this is exactly the cost phase
   * 7's ghost diffing removes.
   *
   * DRAIN-ORDER CONTRACT (load-bearing): `getRecentChangedNodeIds()` clears
   * the touched accumulator as a side effect, so `getRecentTouchedComponents()`
   * MUST be drained FIRST. v2 re-emits whole nodes (no per-component diffing),
   * but the drain keeps the engine's accumulator semantics intact.
   */
  serializeIncremental(): ArrayBuffer {
    if (this.overlayDirty || this.overlayActive()) {
      return this.serializeBulk();
    }

    void this.graph.getRecentTouchedComponents();
    const changedIds = this.graph.getRecentChangedNodeIds();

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

    return this.encode(records, 0);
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
    const actual = childIds.filter(
      (id) => this.interned.has(id) && this.parentOf.get(id) === parent,
    );

    const cached = this.childOrder.get(parent) ?? [];
    const predicted = cached.filter(
      (id) => this.interned.has(id) && this.parentOf.get(id) === parent,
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
    return this.localScene.isEnabled() && !this.localScene.isEmpty();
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
   * points, path, image — each present iff non-empty/applicable) and their
   * sectionMask. A frame with the `instance` component serializes as bare
   * CORE (sectionMask = 0) — instances render from their variant's snapshot.
   */
  private sectionsOf(node: BaseNode): NodeSections {
    const sections: NodeSections = { mask: 0 };
    if (node.components.instance !== undefined) return sections;

    const fills = node.components.fills?.fills;
    if (fills !== undefined && fills.length > 0) {
      sections.fills = fills;
      sections.mask |= SECTION_BITS.fills;
    }
    const strokes = node.components.strokes?.strokes;
    if (strokes !== undefined && strokes.length > 0) {
      sections.strokes = strokes;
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
    }
    const image = node.components.image;
    if (image !== undefined) {
      sections.image = image;
      sections.mask |= SECTION_BITS.image;
    }
    const text = node.components.text;
    if (text !== undefined) {
      sections.text = flattenTextDoc(text, (family, weight, italic) =>
        this.fontIdFor(family, weight, italic),
      );
      sections.mask |= SECTION_BITS.text;
    }
    return sections;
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
      for (const stroke of s.strokes) off = encodeStroke(view, off, stroke);
    }
    if (s.effects !== undefined) {
      view.setUint16(off, assertU16Count(s.effects.length, 'effect'), true);
      off += 2;
      for (const effect of s.effects) off = encodeEffect(view, off, effect);
    }
    if (s.points !== undefined) off = encodePoints(view, off, s.points, s.arrowheads);
    if (s.path !== undefined) off = encodePath(view, off, s.path);
    if (s.image !== undefined) {
      off = encodeImageRef(view, off, this.assetIdFor(s.image.src), s.image.fit);
    }
    if (s.text !== undefined) off = encodeText(view, off, s.text);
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

  /** Intern an image src, assigning a fresh monotonic asset id on first sight. */
  private assetIdFor(src: string): number {
    const existing = this.assetIds.get(src);
    if (existing !== undefined) return existing;
    const id = this.nextAssetId++;
    this.assetIds.set(src, id);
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
   * Write the fixed 64 B CORE block. Pads/_reserved stay zero (fresh buffer).
   * `parentId` is the EFFECTIVE parent the record was visited under — never
   * `node.parentId` (a LocalScene-reparented real node keeps its committed
   * parent on the node object).
   */
  private writeCore(
    view: DataView,
    off: number,
    node: BaseNode,
    parentId: string | null,
    sectionMask: number,
  ): void {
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
    view.setFloat32(
      off + CORE_OFFSETS.cornerSmoothing,
      node.components.cornerSmoothing?.cornerSmoothing ?? 0,
      true,
    );
    view.setUint16(off + CORE_OFFSETS.sectionMask, sectionMask, true);
  }

  /** Two-pass encode: measure every record's body, then exact-size write. */
  private encode(records: readonly RecordV2[], headerFlags: number): ArrayBuffer {
    const plans: RecordPlan[] = records.map((record) => {
      if (record.op === OPS.UPSERT) {
        const sections = this.sectionsOf(record.node);
        return { record, sections, bodyLen: UPSERT_CORE_SIZE + this.measureSections(sections) };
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

interface RecordPlan {
  record: RecordV2;
  bodyLen: number;
  sections?: NodeSections;
}

/** The variable sections present on one node, plus their sectionMask. */
interface NodeSections {
  mask: number;
  fills?: readonly Fill[];
  strokes?: readonly Stroke[];
  effects?: readonly Effect[];
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  path?: PathComponent;
  image?: ImageComponent;
  text?: FlatTextDoc;
}

/** Write the 12 B header at offset 0. Little-endian. */
function writeHeaderV2(view: DataView, count: number, flags: number): void {
  DELTA_MAGIC_BYTES.forEach((byte, i) => view.setUint8(i, byte));
  view.setUint16(4, DELTA_V2_VERSION, true);
  view.setUint32(6, count, true);
  view.setUint16(10, flags, true);
}

/**
 * CORE blend byte. Containers (frame/section kinds) with `'normal'` map to 0
 * (`pass-through` — the D4 mapping: a "normal" container does not flatten its
 * children into an isolated group). Everything else maps through
 * `BLEND_MODES` (`normal` → 1).
 */
function coreBlendMode(kind: number, blendMode: BlendMode): number {
  // CONSTRAINT: this frame/section list must stay in sync with the engine's
  // `acceptsChildren` containers (typeConfig `parenting.acceptsChildren`) — a
  // new container type added there must be added here too, or its "normal"
  // blend would flatten its children into an isolated group instead of
  // pass-through.
  const isContainerKind = kind === KINDS_V2.frame || kind === KINDS_V2.section;
  if (isContainerKind && blendMode === 'normal') return BLEND_MODES['pass-through'];
  return BLEND_MODES[blendMode];
}

/** Normalize the corner radius (scalar or 4-tuple) to a [tl, tr, br, bl] tuple. */
function normalizeCornerRadius(
  corner: NodeComponents['cornerRadius'],
): readonly [number, number, number, number] {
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
