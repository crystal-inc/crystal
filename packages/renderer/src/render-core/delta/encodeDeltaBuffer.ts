import type { SceneGraph } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { BlendMode } from '@repo/paint';
import {
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  REMOVE_SIZE,
  CORE_OFFSETS,
  CORE_FLAGS,
  KINDS_V2,
  OPS,
  DELTA_MAGIC_BYTES,
  DELTA_V2_VERSION,
} from '../generated/deltaLayoutV2';
import {
  assertU16Count,
  encodeComponentProps,
  encodeEffect,
  encodeFill,
  encodeImageRef,
  encodePath,
  encodePoints,
  encodeRadial,
  encodeStroke,
  encodeText,
  measureComponentProps,
  measureEffect,
  measureFill,
  measureImageRef,
  measurePath,
  measurePoints,
  measureRadial,
  measureStroke,
  measureText,
} from './encodeSections';
import {
  sectionsOf,
  variantRef,
  cornerRadiusToWireTuple,
  type NodeSections,
} from './collectNodeSections';
import type { DeltaWireRegistry } from './deltaWireRegistry';

/** REORDER body header: parent u32 + child count u32. */
const REORDER_BODY_HEADER_SIZE = 8;
/** Each REORDER child list entry is one interned u32. */
const REORDER_CHILD_ID_SIZE = 4;

export type RecordV2 =
  | { op: typeof OPS.UPSERT; node: BaseNode; parentId: string | null }
  | { op: typeof OPS.REMOVE; removeId: number }
  | { op: typeof OPS.REORDER; parent: number; childIds: readonly number[] };

interface RecordPlan {
  record: RecordV2;
  bodyLen: number;
  sections?: NodeSections;
}

/**
 * State + policy the encoder threads into its CORE / section writers: the wire
 * registry (id space + intern helpers), the committed graph (for instance
 * variant resolution), and the CORE blend-byte mapping (owned by the shell,
 * passed in to avoid an import cycle).
 */
export interface EncodeContext {
  registry: DeltaWireRegistry;
  graph: SceneGraph;
  coreBlendMode: (kind: number, blendMode: BlendMode) => number;
}

/** Exact byte size of a node's variable sections (two-pass sizing). */
function measureSections(s: NodeSections): number {
  let size = 0;
  if (s.fills !== undefined)
    size += 2 + s.fills.reduce((n, f) => n + measureFill(f), 0);
  if (s.strokes !== undefined)
    size += 2 + s.strokes.reduce((n, st) => n + measureStroke(st), 0);
  if (s.effects !== undefined)
    size += 2 + s.effects.reduce((n, e) => n + measureEffect(e), 0);
  if (s.points !== undefined) size += measurePoints(s.points);
  if (s.path !== undefined) size += measurePath(s.path);
  if (s.image !== undefined) size += measureImageRef(s.image);
  if (s.text !== undefined) size += measureText(s.text);
  if (s.componentProps !== undefined)
    size += measureComponentProps(s.componentProps);
  if (s.radial !== undefined) size += measureRadial(s.radial);
  return size;
}

/** Write the sections in the FIXED wire order; returns the new offset. */
function writeSections(
  view: DataView,
  off: number,
  s: NodeSections,
  registry: DeltaWireRegistry,
): number {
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
  if (s.points !== undefined)
    off = encodePoints(view, off, s.points, s.arrowheads);
  if (s.path !== undefined) off = encodePath(view, off, s.path);
  if (s.image !== undefined) {
    off = encodeImageRef(view, off, registry.assetIdFor(s.image.src), s.image);
  }
  if (s.text !== undefined) off = encodeText(view, off, s.text);
  if (s.componentProps !== undefined)
    off = encodeComponentProps(view, off, s.componentProps);
  if (s.radial !== undefined) off = encodeRadial(view, off, s.radial);
  return off;
}

/**
 * Write the fixed CORE block (`UPSERT_CORE_SIZE` bytes). Pads/_reserved stay
 * zero (fresh buffer).
 * `parentId` is the EFFECTIVE parent the record was visited under — never
 * `node.parentId` (a LocalScene-reparented real node keeps its committed
 * parent on the node object).
 */
function writeCore(
  view: DataView,
  off: number,
  node: BaseNode,
  parentId: string | null,
  sectionMask: number,
  ctx: EncodeContext,
): void {
  const { registry, graph, coreBlendMode } = ctx;
  // C.7 — instance kind override. An instance is
  // a `frame`-typed node carrying the `instance` component; on the wire it is
  // its OWN kind (11), so the Rust mirror snapshots its variant subtree to an
  // offscreen surface instead of painting the bare frame body. `variantId`
  // rides in the CORE `_reserved` u32 (interned like any node id; 0 when the
  // variant isn't in the serializable scene — the reader paints nothing).
  const instance = node.components.instance;
  const kind = instance !== undefined ? KINDS_V2.instance : KINDS_V2[node.type];
  const t = node.components.transform;
  const a = node.components.appearance;

  view.setUint32(off + CORE_OFFSETS.id, registry.intern(node.id), true);
  view.setUint32(
    off + CORE_OFFSETS.parent,
    parentId !== null ? registry.intern(parentId) : 0, // root / null parent → reserved 0
    true,
  );
  view.setUint8(off + CORE_OFFSETS.kind, kind);
  if (instance !== undefined) {
    view.setUint32(
      off + CORE_OFFSETS._reserved,
      variantRef(graph, registry, instance.variantId),
      true,
    );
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
  // `skew` is optional on the component and absent means "no shear", so the
  // wire carries the 0 the Rust twin would otherwise have to invent.
  view.setFloat32(off + CORE_OFFSETS.skew, t.skew ?? 0, true);
  view.setFloat32(off + CORE_OFFSETS.opacity, a.opacity, true);

  const corner = cornerRadiusToWireTuple(node.components.cornerRadius);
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

/** Write the 12 B header at offset 0. Little-endian. */
function writeHeaderV2(view: DataView, count: number, flags: number): void {
  DELTA_MAGIC_BYTES.forEach((byte, i) => view.setUint8(i, byte));
  view.setUint16(4, DELTA_V2_VERSION, true);
  view.setUint32(6, count, true);
  view.setUint16(10, flags, true);
}

/** Two-pass encode: measure every record's body, then exact-size write. */
export function encodeRecords(
  records: readonly RecordV2[],
  headerFlags: number,
  ctx: EncodeContext,
): ArrayBuffer {
  const plans: RecordPlan[] = records.map((record) => {
    if (record.op === OPS.UPSERT) {
      const sections = sectionsOf(record.node, ctx.graph, ctx.registry);
      return {
        record,
        sections,
        bodyLen: UPSERT_CORE_SIZE + measureSections(sections),
      };
    }
    if (record.op === OPS.REMOVE) return { record, bodyLen: REMOVE_SIZE };
    return {
      record,
      bodyLen:
        REORDER_BODY_HEADER_SIZE +
        REORDER_CHILD_ID_SIZE * record.childIds.length,
    };
  });

  const total = plans.reduce(
    (n, p) => n + RECORD_TAG_V2_SIZE + p.bodyLen,
    HEADER_SIZE,
  );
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
      writeCore(
        view,
        bodyOff,
        plan.record.node,
        plan.record.parentId,
        plan.sections.mask,
        ctx,
      );
      const end = writeSections(
        view,
        bodyOff + UPSERT_CORE_SIZE,
        plan.sections,
        ctx.registry,
      );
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
        view.setUint32(
          bodyOff + REORDER_BODY_HEADER_SIZE + i * REORDER_CHILD_ID_SIZE,
          childId,
          true,
        );
      });
    }
    off = bodyOff + plan.bodyLen;
  }
  return buf;
}
