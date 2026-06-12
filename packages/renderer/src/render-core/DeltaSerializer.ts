import type { SceneGraph } from '@repo/engine/scene';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { Fill, SolidPaint } from '@repo/paint';
import {
  HEADER_SIZE,
  RECORD_TAG_SIZE,
  UPSERT_SIZE,
  REMOVE_SIZE,
  OPS,
  KINDS,
  HEADER_FLAGS,
  UPSERT_FLAGS,
  writeHeader,
  writeUpsert,
  type UpsertRecord,
} from './generated/deltaLayout';

/**
 * The TS WRITER half of the renderer-v2 delta boundary.
 *
 * Reads a {@link SceneGraph} and produces compact binary delta `ArrayBuffer`s
 * that the Rust render core (`@repo/render-core`) applies to its scene mirror.
 *
 * v1 schema scope is INTENTIONALLY narrow: only `rect` and `frame` nodes;
 * fields = id, parent, kind, transform, opacity+visible, ONE solid fill (rgba
 * u32), cornerRadius (4×f32), clipContent. Other node types / gradients /
 * strokes / effects / text arrive in phase 4 via new schema versions.
 */
export class DeltaSerializer {
  private readonly graph: SceneGraph;

  /**
   * Intern table mapping string node ids to compact u32 ids the binary
   * protocol speaks. Monotonic counter starting at 1 — 0 is reserved for the
   * root / null parent. REMOVE retires an id (the number is NOT reused in v1).
   */
  private readonly interned = new Map<string, number>();
  private nextInternId = 1;

  constructor(graph: SceneGraph) {
    this.graph = graph;
  }

  /**
   * Returns the interned u32 for a live node id, or `undefined` when the id
   * isn't interned (never seen, or retired by a REMOVE). Used by `set_modifier`
   * (Task D.6) to address a node in the Rust mirror.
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
   * Full scene snapshot. Sets the header BULK flag and RESETS the intern table
   * + counter (a bulk delta re-establishes the id space from scratch). Records
   * are emitted DFS, parents before children, so the reader can attach each
   * node to an already-present parent.
   */
  serializeBulk(): ArrayBuffer {
    this.interned.clear();
    this.nextInternId = 1;

    // DFS parents-before-children from the roots. Unsupported-kind nodes are
    // skipped as WHOLE SUBTREES: emitting a child under a parent that is never
    // upserted would intern a phantom parent id — the child would sit in an
    // unreachable mirror bucket and LEAK when the skipped container is removed
    // (the engine surfaces only the container's id; the reader's cascade can't
    // find children of an id it never stored).
    const ordered: BaseNode[] = [];
    const visit = (id: string): void => {
      const node = this.graph.getNode(id);
      if (node === undefined) return;
      if (!isSerializableKind(node.type)) return;
      ordered.push(node);
      for (const childId of this.graph.getChildIds(id)) visit(childId);
    };
    for (const rootId of this.graph.getRootIds()) visit(rootId);

    const records: EmittedRecord[] = [];
    for (const node of ordered) {
      const rec = this.toUpsert(node);
      if (rec !== null) records.push({ op: OPS.UPSERT, upsert: rec });
    }
    return this.encode(records, HEADER_FLAGS.BULK);
  }

  /**
   * Incremental delta from the engine's dirty-pull. A node in the changed set
   * that's absent from the graph → REMOVE; present → UPSERT.
   *
   * DRAIN-ORDER CONTRACT (load-bearing): `getRecentChangedNodeIds()` clears the
   * touched accumulator as a side effect, so we MUST drain
   * `getRecentTouchedComponents()` FIRST. We don't need the touched map's
   * contents for v1 (we re-emit the whole node), but draining it first keeps
   * the engine's accumulator semantics intact for any other poller. See the
   * engine README's "dirty-pull pair / drain-order".
   */
  serializeIncremental(): ArrayBuffer {
    // Drain touched FIRST (clears nothing on our side, but preserves the
    // contract for co-pollers); then drain the changed ids we act on.
    void this.graph.getRecentTouchedComponents();
    const changedIds = this.graph.getRecentChangedNodeIds();

    const records: EmittedRecord[] = [];
    for (const nodeId of changedIds) {
      const node = this.graph.getNode(nodeId);
      if (node === undefined) {
        // Removed from the graph → REMOVE (if it was ever interned).
        const id = this.interned.get(nodeId);
        if (id === undefined) continue; // never emitted (e.g. a skipped kind)
        // Retire the interned id — the number is NOT reused in v1.
        // TODO(phase4): cascade intern cleanup — the engine's cascading
        // removeNode doesn't emit removed-ids for descendants, so their
        // intern-table entries are orphaned here (the Rust side cascades
        // correctly). Accepted v1 leak.
        this.interned.delete(nodeId);
        records.push({ op: OPS.REMOVE, removeId: id });
        continue;
      }
      if (this.isSerializable(node)) {
        const rec = this.toUpsert(node);
        if (rec !== null) records.push({ op: OPS.UPSERT, upsert: rec });
        continue;
      }
      // Present but NOT serializable — unsupported kind, or (re)parented under
      // an unsupported-kind ancestor. If it was ever emitted, retire it: to the
      // reader, leaving the serializable v1 scene IS a removal (the mirror must
      // not keep painting it at its old location). Serializable descendants are
      // cascaded out by the reader's recursive remove; their TS intern entries
      // leak like the engine-cascade case above (same accepted v1 leak).
      const staleId = this.interned.get(nodeId);
      if (staleId !== undefined) {
        this.interned.delete(nodeId);
        records.push({ op: OPS.REMOVE, removeId: staleId });
      }
    }
    return this.encode(records, 0);
  }

  /**
   * Whether the node is inside the serializable v1 scene: its own kind AND
   * every ancestor's kind must be in `KINDS` (the bulk DFS guarantees this by
   * construction; the incremental path must re-check because a dirty id can be
   * a node living under a skipped container).
   */
  private isSerializable(node: BaseNode): boolean {
    if (!isSerializableKind(node.type)) return false;
    return this.graph.getAncestors(node.id).every((a) => isSerializableKind(a.type));
  }

  /**
   * Map a node to an UPSERT record, or `null` when its type isn't in the v1
   * `KINDS` scope (text/ellipse/line/… — broader kinds arrive in phase 4).
   * Callers guarantee the PARENT chain is serializable (bulk: subtree DFS;
   * incremental: `isSerializable`), so the `parentId` interned here always
   * refers to a node the reader stores — no phantom parents.
   */
  private toUpsert(node: BaseNode): UpsertRecord | null {
    const kind: number | undefined = KINDS[node.type as keyof typeof KINDS];
    if (kind === undefined) return null;

    const id = this.intern(node.id);
    const parent = node.parentId !== null ? this.intern(node.parentId) : 0; // root / null parent → reserved 0

    const t = node.components.transform;
    const a = node.components.appearance;

    let flags = 0;
    if (a.visible) flags |= UPSERT_FLAGS.VISIBLE;
    if (node.components.children?.clipContent) flags |= UPSERT_FLAGS.CLIP_CONTENT;

    return {
      id,
      parent,
      kind,
      flags,
      x: t.x,
      y: t.y,
      w: t.width,
      h: t.height,
      rotation: t.rotation,
      opacity: a.opacity,
      fillRgba: packFillRgba(node.components.fills),
      cornerRadius: normalizeCornerRadius(node.components.cornerRadius),
    };
  }

  /** Encode the records into a single tightly-sized `ArrayBuffer`. */
  private encode(records: readonly EmittedRecord[], headerFlags: number): ArrayBuffer {
    let bodySize = 0;
    for (const r of records) {
      bodySize += RECORD_TAG_SIZE + (r.op === OPS.UPSERT ? UPSERT_SIZE : REMOVE_SIZE);
    }
    const buf = new ArrayBuffer(HEADER_SIZE + bodySize);
    const view = new DataView(buf);
    writeHeader(view, 0, { count: records.length, flags: headerFlags });

    let off = HEADER_SIZE;
    for (const r of records) {
      // Record tag: op u8 at the record start, remaining tag bytes are padding.
      view.setUint8(off, r.op);
      const bodyOff = off + RECORD_TAG_SIZE;
      if (r.op === OPS.UPSERT) {
        writeUpsert(view, bodyOff, r.upsert);
        off = bodyOff + UPSERT_SIZE;
      } else {
        view.setUint32(bodyOff, r.removeId, true);
        off = bodyOff + REMOVE_SIZE;
      }
    }
    return buf;
  }
}

type EmittedRecord =
  | { op: typeof OPS.UPSERT; upsert: UpsertRecord }
  | { op: typeof OPS.REMOVE; removeId: number };

/** Whether a node type is in the v1 wire vocabulary (`rect` / `frame`). */
function isSerializableKind(type: BaseNode['type']): boolean {
  return KINDS[type as keyof typeof KINDS] !== undefined;
}

/**
 * Pack the FIRST visible solid fill into a u32, byte order **0xRRGGBBAA**
 * (R in the most-significant byte). RGBA channels are normalized 0-1 in the
 * engine; we scale to 0-255 and premultiply the fill's `opacity` into the
 * alpha channel for v1.
 *
 * No visible solid fill → 0 (transparent). Gradients / other paint types are
 * treated as "no solid fill" in v1 (also 0) — broader paint arrives in phase 4.
 */
function packFillRgba(fillComponent: NodeComponents['fills']): number {
  if (fillComponent === undefined) return 0;
  const fill = firstVisibleSolidFill(fillComponent.fills);
  if (fill === null) return 0;
  const { color } = fill.paint;
  const r = clampByte(color.r);
  const g = clampByte(color.g);
  const b = clampByte(color.b);
  const a = clampByte(color.a * fill.opacity);
  // 0xRRGGBBAA — use >>> 0 so the result is an unsigned 32-bit integer.
  return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

/** A {@link Fill} whose `paint` is narrowed to {@link SolidPaint}. */
type SolidFill = Fill & { paint: SolidPaint };

function isVisibleSolidFill(fill: Fill): fill is SolidFill {
  return fill.visible && fill.paint.type === 'solid';
}

function firstVisibleSolidFill(fills: readonly Fill[]): SolidFill | null {
  for (const fill of fills) {
    if (isVisibleSolidFill(fill)) return fill;
  }
  return null;
}

function clampByte(normalized: number): number {
  return Math.max(0, Math.min(255, Math.round(normalized * 255)));
}

/** Normalize the corner radius (scalar or 4-tuple) to a [tl, tr, br, bl] tuple. */
function normalizeCornerRadius(
  corner: NodeComponents['cornerRadius'],
): [number, number, number, number] {
  if (corner === undefined) return [0, 0, 0, 0];
  const cr = corner.cornerRadius;
  if (typeof cr === 'number') return [cr, cr, cr, cr];
  return [cr[0], cr[1], cr[2], cr[3]];
}
