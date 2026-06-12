/**
 * TS-side mirror of the Rust v2 reader (`apply_delta_v2` + `ShapesPool`) plus
 * the canonical v2 JSON dump (`dump_json_v2`). Used by the v2 cross-language
 * fixture generator and the v2 delta invariant test.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec — matching the repo convention).
 *
 * This decoder applies the EXACT same pool/cascade rules the Rust `ShapesPool`
 * does (BULK clear, upsert-or-update with append-on-reparent, recursive
 * remove, set-validated REORDER, forward-referenced parents) AND derives the
 * LEGACY v1 `fill_rgba` bridge the same way (first visible SOLID fill, alpha
 * byte premultiplied by the fill's opacity in f32 — pinned until A.8). The
 * canonical dump it produces from a buffer is byte-identical to what Rust's
 * `dump_json_v2` produces from the same bytes. Floats are emitted as f32 BITS
 * (never decimals) — immune to f32/f64 decimal-formatting divergence.
 */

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
  PAINT_TYPES,
  EFFECT_TYPES,
  DELTA_V2_VERSION,
  DELTA_MAGIC_LE,
} from '../../src/render-core/generated/deltaLayoutV2';
import {
  STROKE_POSITIONS,
  ARROWHEADS,
  VERTEX_TYPES,
  FILL_RULES,
  IMAGE_FITS,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
} from '../../src/render-core/encodeSections';
import { f32Bits } from './_deltaDecode';

/** Lowercase kind string keyed by the kind byte. `text` (10) deliberately
 * EXCLUDED — the Rust reader rejects it (fail-fast on drift). */
const KIND_NAME_BY_BYTE: Record<number, string> = Object.fromEntries(
  Object.entries(KINDS_V2)
    .filter(([name]) => name !== 'text')
    .map(([name, byte]) => [byte, name]),
);

const KNOWN_BLEND_BYTES = new Set<number>(Object.values(BLEND_MODES));
const KNOWN_EFFECT_BYTES = new Set<number>(Object.values(EFFECT_TYPES));
const KNOWN_POSITION_BYTES = new Set<number>(Object.values(STROKE_POSITIONS));
const KNOWN_ARROWHEAD_BYTES = new Set<number>(Object.values(ARROWHEADS));
const KNOWN_VERTEX_BYTES = new Set<number>(Object.values(VERTEX_TYPES));
const KNOWN_FILL_RULE_BYTES = new Set<number>(Object.values(FILL_RULES));
const KNOWN_FIT_BYTES = new Set<number>(Object.values(IMAGE_FITS));

function assertKnown(byte: number, known: ReadonlySet<number>, what: string): number {
  if (!known.has(byte)) throw new Error(`unknown ${what} byte ${byte}`);
  return byte;
}

// -- decoded section value mirrors (raw wire bytes kept for enums) ------------

export interface DecodedStopV2 {
  position: number;
  rgba: number;
}

export type DecodedPaintV2 =
  | { type: typeof PAINT_TYPES.solid; rgba: number }
  | { type: typeof PAINT_TYPES.linear; stops: DecodedStopV2[]; angle: number }
  | {
      type: typeof PAINT_TYPES.radial | typeof PAINT_TYPES.diamond;
      stops: DecodedStopV2[];
      center: [number, number];
      radius: [number, number];
    }
  | {
      type: typeof PAINT_TYPES.angular;
      stops: DecodedStopV2[];
      center: [number, number];
      angle: number;
    };

export interface DecodedFillV2 {
  visible: boolean;
  blendMode: number;
  opacity: number;
  paint: DecodedPaintV2;
}

export interface DecodedStrokeV2 {
  visible: boolean;
  blendMode: number;
  position: number;
  opacity: number;
  width: number;
  paint: DecodedPaintV2;
}

export interface DecodedEffectV2 {
  type: number;
  visible: boolean;
  rgba: number;
  offset: [number, number];
  radius: number;
  spread: number;
}

export interface DecodedPointsV2 {
  startArrowhead: number;
  endArrowhead: number;
  points: [number, number][];
}

export interface DecodedVertexV2 {
  x: number;
  y: number;
  handleIn: [number, number] | null;
  handleOut: [number, number] | null;
  vertexType: number;
}

export interface DecodedPathV2 {
  fillRule: number;
  subPaths: { closed: boolean; vertices: DecodedVertexV2[] }[];
}

export interface DecodedImageV2 {
  assetId: number;
  fit: number;
}

/** A decoded v2 shape — mirror of the Rust `Shape` struct (all v2 fields). */
export interface DecodedShapeV2 {
  id: number;
  parent: number;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  clipContent: boolean;
  flipHorizontal: boolean;
  blendMode: number;
  cornerRadius: [number, number, number, number];
  cornerSmoothing: number;
  fills: DecodedFillV2[];
  strokes: DecodedStrokeV2[];
  effects: DecodedEffectV2[];
  points: DecodedPointsV2 | null;
  path: DecodedPathV2 | null;
  image: DecodedImageV2 | null;
  /** LEGACY v1 bridge `0xRRGGBBAA` — first visible solid fill, alpha
   * premultiplied by opacity (removed in A.8). */
  fillRgba: number;
}

/**
 * BRIDGE to A.8 — TS restatement of Rust's `legacy_fill_rgba`: first VISIBLE
 * SOLID fill, alpha byte premultiplied by the fill's opacity. `Math.fround`
 * forces the product onto the f32 lattice (Rust multiplies in f32), so the
 * rounding boundary can't diverge between the two languages.
 */
export function legacyFillRgba(fills: readonly DecodedFillV2[]): number {
  for (const fill of fills) {
    if (!fill.visible) continue;
    if (fill.paint.type === PAINT_TYPES.solid) {
      const alpha = Math.min(
        255,
        Math.max(0, Math.round(Math.fround((fill.paint.rgba & 0xff) * fill.opacity))),
      );
      return ((fill.paint.rgba & 0xffffff00) | alpha) >>> 0;
    }
  }
  return 0;
}

/**
 * Flat shape pool mirroring `packages/render-core/src/scene/shapes_pool.rs`
 * (the v2-relevant parts): parent-link + ORDERED `byParent` index, recursive
 * remove, set-validated reorder, forward-referenced parents.
 */
export class DecodedPoolV2 {
  private readonly shapes = new Map<number, DecodedShapeV2>();
  private readonly byParent = new Map<number, number[]>();

  upsert(shape: DecodedShapeV2): void {
    const existing = this.shapes.get(shape.id);
    if (existing !== undefined) {
      if (existing.parent !== shape.parent) {
        this.unlink(existing.parent, shape.id);
        this.appendChild(shape.parent, shape.id);
      }
    } else {
      this.appendChild(shape.parent, shape.id);
    }
    this.shapes.set(shape.id, shape);
  }

  /** Recursive remove — node + every descendant (matches engine/Rust). */
  remove(id: number): void {
    if (!this.shapes.has(id)) return;
    const victims: number[] = [];
    const stack = [id];
    while (stack.length > 0) {
      const cur = stack.pop() as number;
      victims.push(cur);
      const kids = this.byParent.get(cur);
      if (kids !== undefined) stack.push(...kids);
    }
    const root = this.shapes.get(id);
    if (root !== undefined) this.unlink(root.parent, id);
    for (const victim of victims) {
      this.byParent.delete(victim);
      this.shapes.delete(victim);
    }
  }

  /**
   * Replace `parent`'s ordered child list after validating SET equality (same
   * members, no duplicates). Returns false without mutating on a mismatch —
   * mirror of `ShapesPool::reorder_children`.
   */
  reorderChildren(parent: number, ids: readonly number[]): boolean {
    const current = this.childrenOf(parent);
    if (current.length !== ids.length) return false;
    const remaining = new Set(current);
    for (const id of ids) {
      if (!remaining.delete(id)) return false;
    }
    if (ids.length > 0) this.byParent.set(parent, [...ids]);
    return true;
  }

  clear(): void {
    this.shapes.clear();
    this.byParent.clear();
  }

  /** Live shape ids, ascending — the canonical dump order. */
  sortedIds(): number[] {
    return [...this.shapes.keys()].sort((a, b) => a - b);
  }

  /** Ordered child ids of `parent` (0 = root). Empty if none. */
  childrenOf(parent: number): readonly number[] {
    return this.byParent.get(parent) ?? [];
  }

  get(id: number): DecodedShapeV2 | undefined {
    return this.shapes.get(id);
  }

  private appendChild(parent: number, id: number): void {
    const list = this.byParent.get(parent);
    if (list !== undefined) list.push(id);
    else this.byParent.set(parent, [id]);
  }

  private unlink(parent: number, id: number): void {
    const list = this.byParent.get(parent);
    if (list === undefined) return;
    const pos = list.indexOf(id);
    if (pos >= 0) list.splice(pos, 1);
  }
}

// -- bounds-checked sequential reader (mirror of the Rust `Cursor`) ----------

class Cursor {
  pos: number;

  constructor(
    private readonly view: DataView,
    pos: number,
    private readonly end: number,
  ) {
    this.pos = pos;
  }

  private take(n: number): number {
    if (this.end - this.pos < n) throw new Error('truncated v2 buffer');
    const at = this.pos;
    this.pos += n;
    return at;
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }

  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }

  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }

  f32(): number {
    return this.view.getFloat32(this.take(4), true);
  }

  skip(n: number): void {
    this.take(n);
  }
}

// -- section parsers (mirror apply_delta_v2.rs) ------------------------------

function parsePaint(c: Cursor): DecodedPaintV2 {
  const type = c.u8();
  if (type === PAINT_TYPES.solid) return { type, rgba: c.u32() };
  if (
    type !== PAINT_TYPES.linear &&
    type !== PAINT_TYPES.radial &&
    type !== PAINT_TYPES.angular &&
    type !== PAINT_TYPES.diamond
  ) {
    throw new Error(`unknown paint type byte ${type}`);
  }
  const stopCount = c.u16();
  const stops: DecodedStopV2[] = [];
  for (let i = 0; i < stopCount; i++) {
    stops.push({ position: c.f32(), rgba: c.u32() });
  }
  if (type === PAINT_TYPES.linear) return { type, stops, angle: c.f32() };
  if (type === PAINT_TYPES.angular) {
    return { type, stops, center: [c.f32(), c.f32()], angle: c.f32() };
  }
  return { type, stops, center: [c.f32(), c.f32()], radius: [c.f32(), c.f32()] };
}

function parseFills(c: Cursor): DecodedFillV2[] {
  const count = c.u16();
  const fills: DecodedFillV2[] = [];
  for (let i = 0; i < count; i++) {
    const visible = c.u8() !== 0;
    const blendMode = assertKnown(c.u8(), KNOWN_BLEND_BYTES, 'blend');
    c.skip(2); // pad
    const opacity = c.f32();
    fills.push({ visible, blendMode, opacity, paint: parsePaint(c) });
  }
  return fills;
}

function parseStrokes(c: Cursor): DecodedStrokeV2[] {
  const count = c.u16();
  const strokes: DecodedStrokeV2[] = [];
  for (let i = 0; i < count; i++) {
    const visible = c.u8() !== 0;
    const blendMode = assertKnown(c.u8(), KNOWN_BLEND_BYTES, 'blend');
    const position = assertKnown(c.u8(), KNOWN_POSITION_BYTES, 'stroke position');
    c.skip(1); // pad
    const opacity = c.f32();
    const width = c.f32();
    strokes.push({ visible, blendMode, position, opacity, width, paint: parsePaint(c) });
  }
  return strokes;
}

function parseEffects(c: Cursor): DecodedEffectV2[] {
  const count = c.u16();
  const effects: DecodedEffectV2[] = [];
  for (let i = 0; i < count; i++) {
    const type = assertKnown(c.u8(), KNOWN_EFFECT_BYTES, 'effect');
    const visible = c.u8() !== 0;
    c.skip(2); // pad
    effects.push({
      type,
      visible,
      rgba: c.u32(),
      offset: [c.f32(), c.f32()],
      radius: c.f32(),
      spread: c.f32(),
    });
  }
  return effects;
}

function parsePoints(c: Cursor): DecodedPointsV2 {
  const count = c.u16();
  const startArrowhead = assertKnown(c.u8(), KNOWN_ARROWHEAD_BYTES, 'arrowhead');
  const endArrowhead = assertKnown(c.u8(), KNOWN_ARROWHEAD_BYTES, 'arrowhead');
  const points: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    points.push([c.f32(), c.f32()]);
  }
  return { startArrowhead, endArrowhead, points };
}

function parsePath(c: Cursor): DecodedPathV2 {
  const fillRule = assertKnown(c.u8(), KNOWN_FILL_RULE_BYTES, 'fill rule');
  c.skip(1); // pad
  const subPathCount = c.u16();
  const subPaths: DecodedPathV2['subPaths'] = [];
  for (let i = 0; i < subPathCount; i++) {
    const closed = c.u8() !== 0;
    c.skip(1); // pad
    const vertexCount = c.u16();
    const vertices: DecodedVertexV2[] = [];
    for (let j = 0; j < vertexCount; j++) {
      const x = c.f32();
      const y = c.f32();
      const hIn: [number, number] = [c.f32(), c.f32()];
      const hOut: [number, number] = [c.f32(), c.f32()];
      const vertexType = assertKnown(c.u8(), KNOWN_VERTEX_BYTES, 'vertex type');
      const handleFlags = c.u8();
      c.skip(2); // pad
      vertices.push({
        x,
        y,
        handleIn: (handleFlags & HANDLE_FLAG_IN) !== 0 ? hIn : null,
        handleOut: (handleFlags & HANDLE_FLAG_OUT) !== 0 ? hOut : null,
        vertexType,
      });
    }
    subPaths.push({ closed, vertices });
  }
  return { fillRule, subPaths };
}

function parseImage(c: Cursor): DecodedImageV2 {
  const assetId = c.u32();
  const fit = assertKnown(c.u8(), KNOWN_FIT_BYTES, 'image fit');
  c.skip(3); // pad
  return { assetId, fit };
}

function decodeUpsertV2(view: DataView, bodyOff: number, bodyEnd: number): DecodedShapeV2 {
  if (bodyEnd - bodyOff < UPSERT_CORE_SIZE) throw new Error('truncated v2 CORE block');

  const kindByte = view.getUint8(bodyOff + CORE_OFFSETS.kind);
  const kind = KIND_NAME_BY_BYTE[kindByte];
  if (kind === undefined) throw new Error(`unknown kind byte ${kindByte}`);
  const flags = view.getUint8(bodyOff + CORE_OFFSETS.flags);
  const blendMode = assertKnown(
    view.getUint8(bodyOff + CORE_OFFSETS.blendMode),
    KNOWN_BLEND_BYTES,
    'blend',
  );
  const sectionMask = view.getUint16(bodyOff + CORE_OFFSETS.sectionMask, true);

  const c = new Cursor(view, bodyOff + UPSERT_CORE_SIZE, bodyEnd);
  const fills = (sectionMask & SECTION_BITS.fills) !== 0 ? parseFills(c) : [];
  const strokes = (sectionMask & SECTION_BITS.strokes) !== 0 ? parseStrokes(c) : [];
  const effects = (sectionMask & SECTION_BITS.effects) !== 0 ? parseEffects(c) : [];
  const points = (sectionMask & SECTION_BITS.points) !== 0 ? parsePoints(c) : null;
  const path = (sectionMask & SECTION_BITS.path) !== 0 ? parsePath(c) : null;
  const image = (sectionMask & SECTION_BITS.image) !== 0 ? parseImage(c) : null;
  if (c.pos !== bodyEnd) {
    throw new Error(`bodyLen mismatch: parsed to ${c.pos}, declared end ${bodyEnd}`);
  }

  return {
    id: view.getUint32(bodyOff + CORE_OFFSETS.id, true),
    parent: view.getUint32(bodyOff + CORE_OFFSETS.parent, true),
    kind,
    x: view.getFloat32(bodyOff + CORE_OFFSETS.x, true),
    y: view.getFloat32(bodyOff + CORE_OFFSETS.y, true),
    w: view.getFloat32(bodyOff + CORE_OFFSETS.w, true),
    h: view.getFloat32(bodyOff + CORE_OFFSETS.h, true),
    rotation: view.getFloat32(bodyOff + CORE_OFFSETS.rotation, true),
    opacity: view.getFloat32(bodyOff + CORE_OFFSETS.opacity, true),
    visible: (flags & CORE_FLAGS.VISIBLE) !== 0,
    clipContent: (flags & CORE_FLAGS.CLIP_CONTENT) !== 0,
    flipHorizontal: (flags & CORE_FLAGS.FLIP_HORIZONTAL) !== 0,
    blendMode,
    cornerRadius: [
      view.getFloat32(bodyOff + CORE_OFFSETS.cornerRadius + 0, true),
      view.getFloat32(bodyOff + CORE_OFFSETS.cornerRadius + 4, true),
      view.getFloat32(bodyOff + CORE_OFFSETS.cornerRadius + 8, true),
      view.getFloat32(bodyOff + CORE_OFFSETS.cornerRadius + 12, true),
    ],
    cornerSmoothing: view.getFloat32(bodyOff + CORE_OFFSETS.cornerSmoothing, true),
    fills,
    strokes,
    effects,
    points,
    path,
    image,
    fillRgba: legacyFillRgba(fills),
  };
}

/** Apply a single v2 delta buffer onto `pool` (BULK clears first). */
export function applyDeltaV2ToPool(pool: DecodedPoolV2, buf: ArrayBuffer): void {
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== DELTA_MAGIC_LE) {
    throw new Error(`unexpected delta magic 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== DELTA_V2_VERSION) {
    throw new Error(`unexpected delta version ${version}`);
  }
  const count = view.getUint32(6, true);
  const flags = view.getUint16(10, true);
  if ((flags & HEADER_FLAGS.BULK) !== 0) pool.clear();

  let cursor = HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    // Record tag: op u8 + pad u8x3 + bodyLen u32. Walk via bodyLen.
    const op = view.getUint8(cursor);
    const bodyLen = view.getUint32(cursor + 4, true);
    const bodyOff = cursor + RECORD_TAG_V2_SIZE;
    if (buf.byteLength - bodyOff < bodyLen) throw new Error('truncated v2 record body');
    const bodyEnd = bodyOff + bodyLen;

    if (op === OPS.UPSERT) {
      pool.upsert(decodeUpsertV2(view, bodyOff, bodyEnd));
    } else if (op === OPS.REMOVE) {
      if (bodyLen !== REMOVE_SIZE) throw new Error(`REMOVE bodyLen ${bodyLen}`);
      pool.remove(view.getUint32(bodyOff, true));
    } else if (op === OPS.REORDER) {
      const c = new Cursor(view, bodyOff, bodyEnd);
      const parent = c.u32();
      const idCount = c.u32();
      const ids: number[] = [];
      for (let j = 0; j < idCount; j++) ids.push(c.u32());
      if (c.pos !== bodyEnd) throw new Error('REORDER bodyLen mismatch');
      if (!pool.reorderChildren(parent, ids)) {
        throw new Error(`bad REORDER for parent ${parent}`);
      }
    } else {
      throw new Error(`unknown op ${op}`);
    }
    cursor = bodyEnd;
  }
}

// -- canonical JSON (must byte-match Rust's dump_json_v2) ---------------------

function pairBitsJson(pair: readonly [number, number]): string {
  return `[${f32Bits(pair[0])},${f32Bits(pair[1])}]`;
}

function stopsJson(stops: readonly DecodedStopV2[]): string {
  return `[${stops
    .map((s) => `{"position_bits":${f32Bits(s.position)},"rgba":${s.rgba}}`)
    .join(',')}]`;
}

function paintJson(paint: DecodedPaintV2): string {
  switch (paint.type) {
    case PAINT_TYPES.solid:
      return `{"type":${paint.type},"rgba":${paint.rgba}}`;
    case PAINT_TYPES.linear:
      return `{"type":${paint.type},"stops":${stopsJson(paint.stops)},"angle_bits":${f32Bits(paint.angle)}}`;
    case PAINT_TYPES.angular:
      return (
        `{"type":${paint.type},"stops":${stopsJson(paint.stops)}` +
        `,"center_bits":${pairBitsJson(paint.center)},"angle_bits":${f32Bits(paint.angle)}}`
      );
    default:
      // radial + diamond share the center/radius param shape.
      return (
        `{"type":${paint.type},"stops":${stopsJson(paint.stops)}` +
        `,"center_bits":${pairBitsJson(paint.center)},"radius_bits":${pairBitsJson(paint.radius)}}`
      );
  }
}

function fillJson(fill: DecodedFillV2): string {
  return (
    `{"visible":${fill.visible},"blend_mode":${fill.blendMode}` +
    `,"opacity_bits":${f32Bits(fill.opacity)},"paint":${paintJson(fill.paint)}}`
  );
}

function strokeJson(stroke: DecodedStrokeV2): string {
  return (
    `{"visible":${stroke.visible},"blend_mode":${stroke.blendMode}` +
    `,"position":${stroke.position},"opacity_bits":${f32Bits(stroke.opacity)}` +
    `,"width_bits":${f32Bits(stroke.width)},"paint":${paintJson(stroke.paint)}}`
  );
}

function effectJson(effect: DecodedEffectV2): string {
  return (
    `{"type":${effect.type},"visible":${effect.visible},"rgba":${effect.rgba}` +
    `,"offset_bits":${pairBitsJson(effect.offset)},"radius_bits":${f32Bits(effect.radius)}` +
    `,"spread_bits":${f32Bits(effect.spread)}}`
  );
}

function pointsJson(points: DecodedPointsV2): string {
  return (
    `{"start_arrowhead":${points.startArrowhead},"end_arrowhead":${points.endArrowhead}` +
    `,"points_bits":[${points.points.map(pairBitsJson).join(',')}]}`
  );
}

function vertexJson(v: DecodedVertexV2): string {
  const hIn = v.handleIn !== null ? pairBitsJson(v.handleIn) : 'null';
  const hOut = v.handleOut !== null ? pairBitsJson(v.handleOut) : 'null';
  return (
    `{"x_bits":${f32Bits(v.x)},"y_bits":${f32Bits(v.y)}` +
    `,"handle_in_bits":${hIn},"handle_out_bits":${hOut},"vertex_type":${v.vertexType}}`
  );
}

function pathJson(path: DecodedPathV2): string {
  const subPaths = path.subPaths
    .map((sub) => `{"closed":${sub.closed},"vertices":[${sub.vertices.map(vertexJson).join(',')}]}`)
    .join(',');
  return `{"fill_rule":${path.fillRule},"sub_paths":[${subPaths}]}`;
}

function imageJson(image: DecodedImageV2): string {
  return `{"asset_id":${image.assetId},"fit":${image.fit}}`;
}

/**
 * Canonical compact JSON for one v2 shape — v1's core keys first (same order,
 * incl. the legacy fill_rgba bridge), then the v2 fields. Must byte-match
 * Rust's `dump::write_shape_v2`.
 */
function shapeToCanonicalJsonV2(pool: DecodedPoolV2, s: DecodedShapeV2): string {
  const cr = s.cornerRadius;
  return (
    `{"id":${s.id}` +
    `,"parent":${s.parent}` +
    `,"kind":"${s.kind}"` +
    `,"x_bits":${f32Bits(s.x)}` +
    `,"y_bits":${f32Bits(s.y)}` +
    `,"w_bits":${f32Bits(s.w)}` +
    `,"h_bits":${f32Bits(s.h)}` +
    `,"rotation_bits":${f32Bits(s.rotation)}` +
    `,"opacity_bits":${f32Bits(s.opacity)}` +
    `,"fill_rgba":${s.fillRgba}` +
    `,"visible":${s.visible}` +
    `,"clip_content":${s.clipContent}` +
    `,"corner_radius_bits":[${f32Bits(cr[0])},${f32Bits(cr[1])},${f32Bits(cr[2])},${f32Bits(cr[3])}]` +
    `,"flip_horizontal":${s.flipHorizontal}` +
    `,"blend_mode":${s.blendMode}` +
    `,"corner_smoothing_bits":${f32Bits(s.cornerSmoothing)}` +
    `,"fills":[${s.fills.map(fillJson).join(',')}]` +
    `,"strokes":[${s.strokes.map(strokeJson).join(',')}]` +
    `,"effects":[${s.effects.map(effectJson).join(',')}]` +
    `,"points":${s.points !== null ? pointsJson(s.points) : 'null'}` +
    `,"path":${s.path !== null ? pathJson(s.path) : 'null'}` +
    `,"image":${s.image !== null ? imageJson(s.image) : 'null'}` +
    `,"children":[${pool.childrenOf(s.id).join(',')}]}`
  );
}

/**
 * Canonical compact v2 dump of a pool:
 * `{"roots":[ordered root ids],"shapes":[id-ascending shapes]}`.
 */
export function dumpPoolJsonV2(pool: DecodedPoolV2): string {
  const shapes = pool
    .sortedIds()
    .map((id) => shapeToCanonicalJsonV2(pool, pool.get(id) as DecodedShapeV2));
  return `{"roots":[${pool.childrenOf(0).join(',')}],"shapes":[${shapes.join(',')}]}`;
}

/** Convenience: decode a sequence of v2 buffers into a pool, then dump it. */
export function dumpBuffersJsonV2(buffers: readonly ArrayBuffer[]): string {
  const pool = new DecodedPoolV2();
  for (const buf of buffers) applyDeltaV2ToPool(pool, buf);
  return dumpPoolJsonV2(pool);
}
