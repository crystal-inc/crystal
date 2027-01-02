/**
 * TS-side mirror of the Rust v2 reader (`apply_delta_v2` + `ShapesPool`) plus
 * the canonical v2 JSON dump (`dump_json_v2`). Used by the v2 cross-language
 * fixture generator and the v2 delta invariant test.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec, matching the repo convention).
 *
 * This decoder applies the EXACT same pool/cascade rules the Rust `ShapesPool`
 * does (BULK clear, upsert-or-update with append-on-reparent, recursive
 * remove, set-validated REORDER, forward-referenced parents). The canonical
 * dump it produces from a buffer is byte-identical to what Rust's
 * `dump_json_v2` produces from the same bytes. Floats are emitted as f32 BITS
 * (never decimals): immune to f32/f64 decimal-formatting divergence.
 */

import {
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  REMOVE_SIZE,
  POSITION_RECORD_SIZE,
  POSITION_OFFSETS,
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
  STROKE_POSITIONS,
  STROKE_CAPS,
  ENDPOINTS,
  VERTEX_TYPES,
  FILL_RULES,
  IMAGE_FITS,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
  LONG_COUNT,
  TEXT_ALIGNS,
  TEXT_CASES,
  TEXT_DECORATIONS,
  LINE_HEIGHT_UNITS,
  LETTER_SPACING_UNITS,
  VERTICAL_ALIGNS,
  TEXT_TRUNCATIONS,
  AUTO_RESIZE_MODES,
  LIST_STYLES,
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_SPAN_RECORD_SIZE,
  RADIAL_RECORD_SIZE,
  RADIAL_FLAG_HAS_INNER_RATIO,
} from '../../../src/render-core/generated/deltaLayoutV2';

/** Reinterpret an f32 value as its unsigned 32-bit bit pattern. */
export function f32Bits(value: number): number {
  return new DataView(Float32Array.of(value).buffer).getUint32(0, true);
}

/** Lowercase kind string keyed by the kind byte (all kinds, incl. `text`). */
const KIND_NAME_BY_BYTE: Record<number, string> = Object.fromEntries(
  Object.entries(KINDS_V2).map(([name, byte]) => [byte, name]),
);

const KNOWN_BLEND_BYTES = new Set<number>(Object.values(BLEND_MODES));
const KNOWN_EFFECT_BYTES = new Set<number>(Object.values(EFFECT_TYPES));
const KNOWN_POSITION_BYTES = new Set<number>(Object.values(STROKE_POSITIONS));
const KNOWN_CAP_BYTES = new Set<number>(Object.values(STROKE_CAPS));
const KNOWN_ARROWHEAD_BYTES = new Set<number>(Object.values(ENDPOINTS));
const KNOWN_VERTEX_BYTES = new Set<number>(Object.values(VERTEX_TYPES));
const KNOWN_FILL_RULE_BYTES = new Set<number>(Object.values(FILL_RULES));
// The generated IMAGE_FITS enum front-loads fill/contain/cover (0/1/2); the wire
// reserves 3/4 for crop/tile (hand-written record; see encodeSections.ts).
const IMAGE_FIT_CROP_BYTE = 3;
const IMAGE_FIT_TILE_BYTE = 4;
const KNOWN_FIT_BYTES = new Set<number>([
  ...Object.values(IMAGE_FITS),
  IMAGE_FIT_CROP_BYTE,
  IMAGE_FIT_TILE_BYTE,
]);

// IMAGE flags-byte bits: gate the optional tone / crop / tile blocks.
const IMAGE_FLAG_ADJUST = 1;
const IMAGE_FLAG_CROP = 2;
const IMAGE_FLAG_TILE = 4;
const IMAGE_FLAG_PIXELATED = 8;

// componentProps VALUE kind bytes (B.1a): must match the Rust reader's
// `PROP_VALUE_*` in apply_delta_v2.rs and the encoder's `PROP_VALUE_*`.
const PROP_VALUE_BOOL = 0;
const PROP_VALUE_TEXT = 1;
const PROP_VALUE_REF = 2;
const KNOWN_TEXT_ALIGN_BYTES = new Set<number>(Object.values(TEXT_ALIGNS));
const KNOWN_TEXT_CASE_BYTES = new Set<number>(Object.values(TEXT_CASES));
const KNOWN_TEXT_DECORATION_BYTES = new Set<number>(
  Object.values(TEXT_DECORATIONS),
);
const KNOWN_LINE_HEIGHT_UNIT_BYTES = new Set<number>(
  Object.values(LINE_HEIGHT_UNITS),
);
const KNOWN_LETTER_SPACING_UNIT_BYTES = new Set<number>(
  Object.values(LETTER_SPACING_UNITS),
);
const KNOWN_VERTICAL_ALIGN_BYTES = new Set<number>(
  Object.values(VERTICAL_ALIGNS),
);
const KNOWN_TEXT_TRUNCATION_BYTES = new Set<number>(
  Object.values(TEXT_TRUNCATIONS),
);
const KNOWN_AUTO_RESIZE_BYTES = new Set<number>(
  Object.values(AUTO_RESIZE_MODES),
);
const KNOWN_LIST_STYLE_BYTES = new Set<number>(Object.values(LIST_STYLES));
const KNOWN_DECORATION_STYLE_BYTES = new Set<number>([0, 1, 2, 3]);

function assertKnown(
  byte: number,
  known: ReadonlySet<number>,
  what: string,
): number {
  if (!known.has(byte)) throw new Error(`unknown ${what} byte ${byte}`);
  return byte;
}

// -- decoded section value mirrors (raw wire bytes kept for enums) ------------

export interface DecodedStopV2 {
  position: number;
  rgba: number;
}

/** The optional 2×3 gradient transform (`f32×6`), or `null` when absent. */
export type DecodedGradientTransformV2 =
  [number, number, number, number, number, number] | null;

/** A program use: its interned wire id and its knob floats. */
export interface DecodedProgramUseV2 {
  wireId: number;
  knobs: number[];
}

export type DecodedPaintV2 =
  | { type: typeof PAINT_TYPES.solid; rgba: number }
  | { type: typeof PAINT_TYPES.program; program: DecodedProgramUseV2 }
  | ({ type: typeof PAINT_TYPES.image } & DecodedImageV2)
  | {
      type: typeof PAINT_TYPES.linear;
      stops: DecodedStopV2[];
      angle: number;
      transform: DecodedGradientTransformV2;
    }
  | {
      type: typeof PAINT_TYPES.radial | typeof PAINT_TYPES.diamond;
      stops: DecodedStopV2[];
      center: [number, number];
      radius: [number, number];
      transform: DecodedGradientTransformV2;
    }
  | {
      type: typeof PAINT_TYPES.angular;
      stops: DecodedStopV2[];
      center: [number, number];
      angle: number;
      transform: DecodedGradientTransformV2;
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
  cap: number;
  opacity: number;
  width: number;
  dash: number[];
  dashPhase: number;
  paint: DecodedPaintV2;
  /**
   * PER-SIDE stroke border contour (task 4.7): the `[outer, inner]` even-odd
   * PATH section that follows the paint when the per-side flag @18 is set. Decoded
   * here so the cursor stays byte-aligned; `null` for a uniform stroke. NOT
   * emitted by `strokeJson` (the dump omits it: the Rust `write_stroke` does too),
   * so the cross-language dump equality holds while render-core's structural
   * fixture assertion pins the decoded contour directly.
   */
  border: DecodedPathV2 | null;
}

export interface DecodedEffectV2 {
  type: number;
  visible: boolean;
  blendMode: number;
  rgba: number;
  offset: [number, number];
  radius: number;
  spread: number;
  /** The program payload a program effect (type 5) carries; `null` otherwise. */
  program: DecodedProgramUseV2 | null;
}

export interface DecodedPointsV2 {
  start: number;
  end: number;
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

export interface DecodedRadialV2 {
  pointCount: number;
  innerRatio: number | null;
}

export interface DecodedImageV2 {
  assetId: number;
  fit: number;
  /** 7 tone adjustments (f32) when the ADJUST flag is set, else null. */
  adjust: number[] | null;
  /** 2×3 affine crop (6 f32) when the CROP flag is set, else null. */
  crop: number[] | null;
  /** tileScale (f32) when the TILE flag is set, else null. */
  tileScale: number | null;
  /** The PIXELATED flag: enlarged with hard pixel edges. */
  pixelated: boolean;
}

export interface DecodedSpanV2 {
  fontId: number;
  pmStart: number;
  fontSize: number;
  fontWeight: number;
  fills: DecodedFillV2[];
  letterSpacing: number;
  lineHeight: number;
  lineHeightUnit: number;
  letterSpacingUnit: number;
  fontStyle: number;
  textCase: number;
  textDecoration: number;
  decorationStyle: number;
  decorationColor: number;
  decorationThickness: number;
  decorationOffset: number;
  /** UTF-8 bytes decoded from the trailing blob slice. */
  text: string;
}

export interface DecodedParagraphV2 {
  textAlign: number;
  textWrapStrategy?: 'balance' | 'pretty';
  listStyle: number;
  paragraphSpacing: number;
  paragraphIndent: number;
  listLevel: number;
  spans: DecodedSpanV2[];
}

export interface DecodedTextV2 {
  autoResize: number;
  verticalAlign: number;
  textTruncation: number;
  maxLines: number;
  paragraphs: DecodedParagraphV2[];
}

/** One decoded componentProps VALUE (B.1a): kind byte + payload (bool/text/ref). */
export type DecodedPropValueV2 =
  | { kind: typeof PROP_VALUE_BOOL; bool: boolean }
  | { kind: typeof PROP_VALUE_TEXT; text: string }
  | { kind: typeof PROP_VALUE_REF; ref: number };

/** One decoded instance value pair (interned def-id → value). */
export interface DecodedComponentPropV2 {
  defId: number;
  value: DecodedPropValueV2;
}

/** A decoded v2 shape: mirror of the Rust `Shape` struct (all v2 fields). */
export interface DecodedShapeV2 {
  id: number;
  parent: number;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  skew: number;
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
  radial?: DecodedRadialV2 | null;
  image: DecodedImageV2 | null;
  text: DecodedTextV2 | null;
  /** C.7: interned variant id an instance snapshots (null for every other
   *  kind, and for an instance whose `_reserved` was 0). */
  instanceVariant: number | null;
  /** B.1a: interned `[visible, characters, mainComponent]` def-ids this node
   *  binds; null when the node carries no componentProps section (each slot null
   *  when unbound). */
  componentPropRefs: (number | null)[] | null;
  /** B.1a: an instance's resolved componentProps VALUES; null otherwise. */
  componentProps: DecodedComponentPropV2[] | null;
  /** Occurrence-owned current-layout and authored overrides, separate from source nodes. */
  instanceOverrides?: DecodedInstanceOverridesV2 | null;
}

export interface DecodedInstanceOverridesV2 {
  hashHigh: number;
  hashLow: number;
  records: (ReturnType<typeof parseBaseSections> & {
    sourceId: number;
    coreMask: number;
    sectionMask: number;
    scope: number[];
    opacity: number;
    visible: boolean;
    clipContent: boolean;
    blendMode: number;
    instanceVariant: number | null;
    cornerRadius: [number, number, number, number];
    cornerSmoothing: number;
    width: number;
    height: number;
    x: number;
    y: number;
  })[];
}

/**
 * Flat shape pool mirroring `packages/render-core/src/scene/shapes_pool/`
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

  /** Recursive remove: node + every descendant (matches engine/Rust). */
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
   * members, no duplicates). Returns false without mutating on a mismatch:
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

  /** Live shape ids, ascending: the canonical dump order. */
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
  private readonly view: DataView;
  private readonly end: number;

  constructor(view: DataView, pos: number, end: number) {
    this.view = view;
    this.pos = pos;
    this.end = end;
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

  /** The length a u16 count field stands for (mirror `Cursor::list_len`). */
  listLength(field: number): number {
    return field < LONG_COUNT ? field : this.u32();
  }

  f32(): number {
    return this.view.getFloat32(this.take(4), true);
  }

  /** Read `n` UTF-8 bytes and decode them (used by the componentProps text value). */
  utf8(n: number): string {
    const at = this.take(n);
    return TEXT_BLOB_DECODER.decode(
      new Uint8Array(this.view.buffer, this.view.byteOffset + at, n),
    );
  }

  skip(n: number): void {
    this.take(n);
  }
}

// -- section parsers (mirror apply_delta_v2.rs) ------------------------------

/** wireId u32 + floatCount u16 + pad u16 + floats f32[floatCount]. */
function parseProgramPayload(c: Cursor): DecodedProgramUseV2 {
  const wireId = c.u32();
  const floatCount = c.u16();
  c.skip(2); // pad
  const knobs: number[] = [];
  for (let i = 0; i < floatCount; i++) knobs.push(c.f32());
  return { wireId, knobs };
}

function parsePaint(c: Cursor): DecodedPaintV2 {
  const type = c.u8();
  if (type === PAINT_TYPES.solid) return { type, rgba: c.u32() };
  if (type === PAINT_TYPES.program)
    return { type, program: parseProgramPayload(c) };
  if (type === PAINT_TYPES.image) return { type, ...parseImage(c) };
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
  // Per-kind geometry FIRST, then the shared trailing transform gate (matches
  // the writer's order + apply_delta_v2.rs's `parse_gradient_transform`).
  if (type === PAINT_TYPES.linear) {
    const angle = c.f32();
    return { type, stops, angle, transform: parseGradientTransform(c) };
  }
  if (type === PAINT_TYPES.angular) {
    const center: [number, number] = [c.f32(), c.f32()];
    const angle = c.f32();
    return { type, stops, center, angle, transform: parseGradientTransform(c) };
  }
  const center: [number, number] = [c.f32(), c.f32()];
  const radius: [number, number] = [c.f32(), c.f32()];
  return { type, stops, center, radius, transform: parseGradientTransform(c) };
}

/** Read the trailing `hasTransform u8` gate + optional `f32×6`. */
function parseGradientTransform(c: Cursor): DecodedGradientTransformV2 {
  if (c.u8() === 0) return null;
  return [c.f32(), c.f32(), c.f32(), c.f32(), c.f32(), c.f32()];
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
    const position = assertKnown(
      c.u8(),
      KNOWN_POSITION_BYTES,
      'stroke position',
    );
    const cap = assertKnown(c.u8(), KNOWN_CAP_BYTES, 'stroke cap');
    const opacity = c.f32();
    const width = c.f32();
    const dashPhase = c.f32();
    const dashCount = c.u16();
    const perSideFlag = c.u8(); // @18, 0 uniform, 1 per-side (border follows the paint)
    c.skip(1); // pad @19
    const dash: number[] = [];
    for (let j = 0; j < dashCount; j++) dash.push(c.f32());
    const paint = parsePaint(c);
    // A per-side stroke carries its even-odd `[outer, inner]` border contour AFTER
    // the paint, encoded as a PATH section: decode it with the SAME reader so the
    // cursor stays aligned for the next stroke / section.
    const border = perSideFlag !== 0 ? parsePath(c) : null;
    strokes.push({
      visible,
      blendMode,
      position,
      cap,
      opacity,
      width,
      dash,
      dashPhase,
      paint,
      border,
    });
  }
  return strokes;
}

function parseEffects(c: Cursor): DecodedEffectV2[] {
  const count = c.u16();
  const effects: DecodedEffectV2[] = [];
  for (let i = 0; i < count; i++) {
    const type = assertKnown(c.u8(), KNOWN_EFFECT_BYTES, 'effect');
    const visible = c.u8() !== 0;
    const blendMode = assertKnown(c.u8(), KNOWN_BLEND_BYTES, 'blend');
    c.skip(1); // pad
    const rgba = c.u32();
    const offset: [number, number] = [c.f32(), c.f32()];
    const radius = c.f32();
    const spread = c.f32();
    const program =
      type === EFFECT_TYPES.program ? parseProgramPayload(c) : null;
    effects.push({
      type,
      visible,
      blendMode,
      rgba,
      offset,
      radius,
      spread,
      program,
    });
  }
  return effects;
}

/**
 * Parse the COMPONENT-PROPS section (B.1a), dispatched on `kind`. Mirrors the
 * Rust `parse_component_props`: both roles LEAD with three interned ref def-ids
 * `[visible, characters, mainComponent] u32×3` (0 = unbound → the whole prefix
 * decodes to null when all three are 0); an `instance` node then carries its
 * `componentProperties` VALUES (`count u16`, then per value `defId u32 + kind u8
 * + payload`).
 */
function parseComponentProps(
  c: Cursor,
  kind: string,
): { refs: (number | null)[] | null; values: DecodedComponentPropV2[] | null } {
  const visible = c.u32();
  const characters = c.u32();
  const mainComponent = c.u32();
  const refsArr: (number | null)[] = [
    visible !== 0 ? visible : null,
    characters !== 0 ? characters : null,
    mainComponent !== 0 ? mainComponent : null,
  ];
  const refs = refsArr.some((r) => r !== null) ? refsArr : null;

  if (kind !== 'instance') return { refs, values: null };

  const count = c.u16();
  const values: DecodedComponentPropV2[] = [];
  for (let i = 0; i < count; i++) {
    const defId = c.u32();
    const kindByte = c.u8();
    let value: DecodedPropValueV2;
    if (kindByte === PROP_VALUE_BOOL) {
      value = { kind: PROP_VALUE_BOOL, bool: c.u8() !== 0 };
    } else if (kindByte === PROP_VALUE_REF) {
      value = { kind: PROP_VALUE_REF, ref: c.u32() };
    } else if (kindByte === PROP_VALUE_TEXT) {
      const len = c.u32();
      value = { kind: PROP_VALUE_TEXT, text: c.utf8(len) };
    } else {
      throw new Error(`unknown componentProp value kind ${kindByte}`);
    }
    values.push({ defId, value });
  }
  return { refs, values };
}

function parsePoints(c: Cursor): DecodedPointsV2 {
  const field = c.u16();
  const start = assertKnown(c.u8(), KNOWN_ARROWHEAD_BYTES, 'arrowhead');
  const end = assertKnown(c.u8(), KNOWN_ARROWHEAD_BYTES, 'arrowhead');
  const count = c.listLength(field);
  const points: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    points.push([c.f32(), c.f32()]);
  }
  return { start, end, points };
}

function parsePath(c: Cursor): DecodedPathV2 {
  const fillRule = assertKnown(c.u8(), KNOWN_FILL_RULE_BYTES, 'fill rule');
  c.skip(1); // pad
  const subPathCount = c.listLength(c.u16());
  const subPaths: DecodedPathV2['subPaths'] = [];
  for (let i = 0; i < subPathCount; i++) {
    const closed = c.u8() !== 0;
    c.skip(1); // pad
    const vertexCount = c.listLength(c.u16());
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

function parseRadial(c: Cursor): DecodedRadialV2 {
  const start = c.pos;
  const pointCount = c.u16();
  const flags = c.u8();
  c.skip(1); // pad
  const rawInnerRatio = c.f32();
  if (c.pos - start !== RADIAL_RECORD_SIZE)
    throw new Error('invalid RADIAL record size');
  if ((flags & ~RADIAL_FLAG_HAS_INNER_RATIO) !== 0) {
    throw new Error(`unknown RADIAL flags ${flags}`);
  }
  if (pointCount < 3 || pointCount > 60 || !Number.isFinite(rawInnerRatio)) {
    throw new Error('invalid radial geometry');
  }
  const innerRatio =
    (flags & RADIAL_FLAG_HAS_INNER_RATIO) !== 0 ? rawInnerRatio : null;
  if (innerRatio !== null && (innerRatio < 0 || innerRatio > 1)) {
    throw new Error('invalid radial geometry');
  }
  return { pointCount, innerRatio };
}

function parseImage(c: Cursor): DecodedImageV2 {
  const assetId = c.u32();
  const fit = assertKnown(c.u8(), KNOWN_FIT_BYTES, 'image fit');
  const flags = c.u8();
  c.skip(2); // _pad u16
  const adjust =
    (flags & IMAGE_FLAG_ADJUST) !== 0
      ? Array.from({ length: 7 }, () => c.f32())
      : null;
  const crop =
    (flags & IMAGE_FLAG_CROP) !== 0
      ? Array.from({ length: 6 }, () => c.f32())
      : null;
  const tileScale = (flags & IMAGE_FLAG_TILE) !== 0 ? c.f32() : null;
  const pixelated = (flags & IMAGE_FLAG_PIXELATED) !== 0;
  return { assetId, fit, adjust, crop, tileScale, pixelated };
}

/**
 * Parse the TEXT section: container header + per-paragraph [header + N span
 * records], then a trailing UTF-8 blob the spans index into by accumulating
 * `byteLen` in span order. Mirrors the encoder's layout exactly. Reads
 * directly off `view` at the section's known fixed offsets (the spans precede
 * the blob, so the sequential Cursor can't model it), then advances `c` past
 * the whole section.
 */
function parseText(
  c: Cursor,
  view: DataView,
  blobDecoder: TextDecoder,
): DecodedTextV2 {
  const base = c.pos;
  let off = base;

  const autoResize = assertKnown(
    view.getUint8(off + 0),
    KNOWN_AUTO_RESIZE_BYTES,
    'autoResize',
  );
  const verticalAlign = assertKnown(
    view.getUint8(off + 1),
    KNOWN_VERTICAL_ALIGN_BYTES,
    'verticalAlign',
  );
  const textTruncation = assertKnown(
    view.getUint8(off + 2),
    KNOWN_TEXT_TRUNCATION_BYTES,
    'textTruncation',
  );
  // _pad u8 @3.
  const maxLines = view.getInt32(off + 4, true);
  // _pad2 u16 @10.

  // The length a count field stands for, moving `off` from its header's end to its list.
  const listLength = (field: number, headerEnd: number): number => {
    const header = new Cursor(view, headerEnd, view.byteLength);
    const length = header.listLength(field);
    off = header.pos;
    return length;
  };
  const paragraphCount = listLength(
    view.getUint16(off + 8, true),
    off + TEXT_CONTAINER_HEADER_SIZE,
  );

  // Collect paragraph + span records first; the blob follows them.
  const paragraphs: DecodedParagraphV2[] = [];
  const spanByteLens: number[] = [];
  for (let p = 0; p < paragraphCount; p++) {
    const spanField = view.getUint16(off + 0, true);
    const textAlign = assertKnown(
      view.getUint8(off + 2),
      KNOWN_TEXT_ALIGN_BYTES,
      'textAlign',
    );
    const listStyle = assertKnown(
      view.getUint8(off + 3),
      KNOWN_LIST_STYLE_BYTES,
      'listStyle',
    );
    const paragraphSpacing = view.getFloat32(off + 4, true);
    const paragraphIndent = view.getFloat32(off + 8, true);
    const listLevel = view.getUint16(off + 12, true);
    const wrapFlags = view.getUint16(off + 14, true);
    if (wrapFlags > 2) throw new Error('unknown paragraph wrapping flags');
    const textWrapStrategy =
      wrapFlags === 1 ? 'balance' : wrapFlags === 2 ? 'pretty' : undefined;
    const spanCount = listLength(spanField, off + TEXT_PARAGRAPH_HEADER_SIZE);

    const spans: DecodedSpanV2[] = [];
    for (let s = 0; s < spanCount; s++) {
      const fontId = view.getUint32(off + 0, true);
      const pmStart = view.getUint32(off + 4, true);
      const byteLen = view.getUint32(off + 8, true);
      const fontSize = view.getFloat32(off + 12, true);
      const fontWeight = view.getUint32(off + 16, true);
      const fillsByteLength = view.getUint32(off + 20, true);
      const letterSpacing = view.getFloat32(off + 24, true);
      const lineHeight = view.getFloat32(off + 28, true);
      const lineHeightUnit = assertKnown(
        view.getUint8(off + 32),
        KNOWN_LINE_HEIGHT_UNIT_BYTES,
        'lineHeightUnit',
      );
      const letterSpacingUnit = assertKnown(
        view.getUint8(off + 33),
        KNOWN_LETTER_SPACING_UNIT_BYTES,
        'letterSpacingUnit',
      );
      const fontStyle = view.getUint8(off + 34);
      const textCase = assertKnown(
        view.getUint8(off + 35),
        KNOWN_TEXT_CASE_BYTES,
        'textCase',
      );
      const textDecoration = assertKnown(
        view.getUint8(off + 36),
        KNOWN_TEXT_DECORATION_BYTES,
        'textDecoration',
      );
      const decorationStyle = assertKnown(
        view.getUint8(off + 37),
        KNOWN_DECORATION_STYLE_BYTES,
        'decorationStyle',
      );
      // _pad u16 @38.
      const decorationColor = view.getUint32(off + 40, true);
      const decorationThickness = view.getFloat32(off + 44, true);
      const decorationOffset = view.getFloat32(off + 48, true);
      off += TEXT_SPAN_RECORD_SIZE;
      const fillCursor = new Cursor(view, off, off + fillsByteLength);
      const fills = parseFills(fillCursor);
      if (fillCursor.pos !== off + fillsByteLength)
        throw new Error('text Fill length mismatch');
      off += fillsByteLength;

      spanByteLens.push(byteLen);
      spans.push({
        fontId,
        pmStart,
        fontSize,
        fontWeight,
        fills,
        letterSpacing,
        lineHeight,
        lineHeightUnit,
        letterSpacingUnit,
        fontStyle,
        textCase,
        textDecoration,
        decorationStyle,
        decorationColor,
        decorationThickness,
        decorationOffset,
        text: '', // filled from the blob below
      });
    }
    paragraphs.push({
      textAlign,
      ...(textWrapStrategy ? { textWrapStrategy } : {}),
      listStyle,
      paragraphSpacing,
      paragraphIndent,
      listLevel,
      spans,
    });
  }

  // Slice each span's text out of the trailing blob, in span order.
  let blobOff = off;
  const flat = paragraphs.flatMap((p) => p.spans);
  flat.forEach((span, i) => {
    const len = spanByteLens[i] as number;
    span.text = blobDecoder.decode(
      new Uint8Array(view.buffer, view.byteOffset + blobOff, len),
    );
    blobOff += len;
  });

  // Advance the section cursor past the header + records + blob.
  c.skip(blobOff - base);

  return { autoResize, verticalAlign, textTruncation, maxLines, paragraphs };
}

/** Base section order shared with the production Rust upsert/override reader. */
function parseBaseSections(
  c: Cursor,
  view: DataView,
  sectionMask: number,
  kind: string,
) {
  const fills = (sectionMask & SECTION_BITS.fills) !== 0 ? parseFills(c) : [];
  const strokes =
    (sectionMask & SECTION_BITS.strokes) !== 0 ? parseStrokes(c) : [];
  const effects =
    (sectionMask & SECTION_BITS.effects) !== 0 ? parseEffects(c) : [];
  const points =
    (sectionMask & SECTION_BITS.points) !== 0 ? parsePoints(c) : null;
  const path = (sectionMask & SECTION_BITS.path) !== 0 ? parsePath(c) : null;
  const image = (sectionMask & SECTION_BITS.image) !== 0 ? parseImage(c) : null;
  const text =
    (sectionMask & SECTION_BITS.text) !== 0
      ? parseText(c, view, TEXT_BLOB_DECODER)
      : null;
  const props =
    (sectionMask & SECTION_BITS.componentProps) !== 0
      ? parseComponentProps(c, kind)
      : { refs: null, values: null };
  const radial =
    (sectionMask & SECTION_BITS.radial) !== 0 ? parseRadial(c) : null;
  return {
    fills,
    strokes,
    effects,
    points,
    path,
    image,
    text,
    radial,
    componentPropRefs: props.refs,
    componentProps: props.values,
  };
}

/** Mirrors scene/apply_delta_v2/instance_overrides.rs, including scoped records.
 * Every payload is parsed; the enclosing upsert still requires exact body length.
 */
function parseInstanceOverrides(
  c: Cursor,
  view: DataView,
): DecodedInstanceOverridesV2 {
  const hashHigh = c.u32();
  const hashLow = c.u32();
  const count = c.u16();
  const records: DecodedInstanceOverridesV2['records'] = [];
  for (let index = 0; index < count; index++) {
    const sourceId = c.u32();
    const coreMask = c.u16();
    const sectionMask = c.u16();
    const scopeCount = c.u16();
    c.skip(2);
    const opacity = c.f32();
    const visible = c.u8() !== 0;
    const clipContent = c.u8() !== 0;
    const blendMode = assertKnown(c.u8(), KNOWN_BLEND_BYTES, 'blend');
    c.skip(1);
    const variant = c.u32();
    const cornerRadius: [number, number, number, number] = [
      c.f32(),
      c.f32(),
      c.f32(),
      c.f32(),
    ];
    const cornerSmoothing = c.f32();
    const width = c.f32();
    const height = c.f32();
    const x = c.f32();
    const y = c.f32();
    const scope = Array.from({ length: scopeCount }, () => c.u32());
    records.push({
      sourceId,
      coreMask,
      sectionMask,
      scope,
      opacity,
      visible,
      clipContent,
      blendMode,
      instanceVariant: variant === 0 ? null : variant,
      cornerRadius,
      cornerSmoothing,
      width,
      height,
      x,
      y,
      ...parseBaseSections(c, view, sectionMask, 'instance'),
    });
  }
  return { hashHigh, hashLow, records };
}

function decodeUpsertV2(
  view: DataView,
  bodyOff: number,
  bodyEnd: number,
): DecodedShapeV2 {
  if (bodyEnd - bodyOff < UPSERT_CORE_SIZE)
    throw new Error('truncated v2 CORE block');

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
  const sections = parseBaseSections(c, view, sectionMask, kind);
  const { radial, path } = sections;
  const instanceOverrides =
    (sectionMask & SECTION_BITS.instanceOverrides) !== 0
      ? parseInstanceOverrides(c, view)
      : null;
  if (c.pos !== bodyEnd) {
    throw new Error(
      `bodyLen mismatch: parsed to ${c.pos}, declared end ${bodyEnd}`,
    );
  }

  // C.7: an instance node's interned variant id rides in CORE `_reserved`
  // (0 = no live/serializable variant → null). Only `instance` carries it; the
  // Rust reader gates the same way, so the dumps match.
  const reserved = view.getUint32(bodyOff + CORE_OFFSETS._reserved, true);
  const instanceVariant =
    kind === 'instance' && reserved !== 0 ? reserved : null;

  if (kind === 'polygon') {
    if (radial === null || radial.innerRatio !== null || path !== null) {
      throw new Error('invalid polygon geometry');
    }
  } else if (kind === 'star') {
    if (radial === null || radial.innerRatio === null || path !== null) {
      throw new Error('invalid star geometry');
    }
  } else if (radial !== null) {
    throw new Error('RADIAL section is only valid for polygon/star');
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
    skew: view.getFloat32(bodyOff + CORE_OFFSETS.skew, true),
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
    cornerSmoothing: view.getFloat32(
      bodyOff + CORE_OFFSETS.cornerSmoothing,
      true,
    ),
    ...sections,
    instanceVariant,
    instanceOverrides,
  };
}

/** Shared UTF-8 decoder for span blob slices. */
const TEXT_BLOB_DECODER = new TextDecoder();

// Rust Shape::PartialEq treats signed zero as equal, and NaN as unequal.
// An equal UPSERT retains the prior shape bits instead of replacing the pool.
function sameDecodedValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') return a === b;
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  )
    return false;
  const keys = Object.keys(a),
    other = Object.keys(b);
  return (
    keys.length === other.length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) &&
        sameDecodedValue(Reflect.get(a, key), Reflect.get(b, key)),
    )
  );
}

/** Apply a single v2 delta buffer onto `pool` (BULK clears first). */
export function applyDeltaV2ToPool(
  pool: DecodedPoolV2,
  buf: ArrayBuffer,
): void {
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
    if (buf.byteLength - bodyOff < bodyLen)
      throw new Error('truncated v2 record body');
    const bodyEnd = bodyOff + bodyLen;

    if (op === OPS.UPSERT) {
      const shape = decodeUpsertV2(view, bodyOff, bodyEnd);
      if (!sameDecodedValue(pool.get(shape.id), shape)) pool.upsert(shape);
    } else if (op === OPS.POSITION) {
      if ((flags & HEADER_FLAGS.BULK) !== 0)
        throw new Error('POSITION in BULK');
      if (bodyLen !== POSITION_RECORD_SIZE)
        throw new Error(`POSITION bodyLen ${bodyLen}`);
      const id = view.getUint32(bodyOff + POSITION_OFFSETS.id, true);
      const shape = pool.get(id);
      if (shape === undefined) throw new Error('MissingPositionNode');
      const x = view.getFloat32(bodyOff + POSITION_OFFSETS.x, true);
      const y = view.getFloat32(bodyOff + POSITION_OFFSETS.y, true);
      if (shape.x !== x || shape.y !== y) pool.upsert({ ...shape, x, y });
    } else if (op === OPS.FILLS) {
      if ((flags & HEADER_FLAGS.BULK) !== 0) throw new Error('FILLS in BULK');
      const c = new Cursor(view, bodyOff, bodyEnd);
      const id = c.u32();
      const fills = parseFills(c);
      if (c.pos !== bodyEnd) throw new Error('FILLS bodyLen mismatch');
      const shape = pool.get(id);
      if (shape === undefined) throw new Error('MissingPositionNode');
      const text = shape.text && {
        ...shape.text,
        paragraphs: shape.text.paragraphs.map((paragraph) => ({
          ...paragraph,
          spans: paragraph.spans.map((span) => ({ ...span, fills })),
        })),
      };
      const next = { ...shape, fills, ...(text ? { text } : {}) };
      if (!sameDecodedValue(shape, next)) pool.upsert(next);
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

/** Emit `,"transform_bits":[…]` ONLY when present: mirrors dump.rs. */
function transformBitsJson(transform: DecodedGradientTransformV2): string {
  if (transform === null) return '';
  return `,"transform_bits":[${transform.map((v) => f32Bits(v)).join(',')}]`;
}

/** Mirrors dump.rs `write_program`: wire id, then the knobs as f32 bits. */
function programJson(program: DecodedProgramUseV2): string {
  return (
    `{"wire_id":${program.wireId}` +
    `,"knob_bits":[${program.knobs.map(f32Bits).join(',')}]}`
  );
}

function paintJson(paint: DecodedPaintV2): string {
  switch (paint.type) {
    case PAINT_TYPES.solid:
      return `{"type":${paint.type},"rgba":${paint.rgba}}`;
    case PAINT_TYPES.program:
      return `{"type":${paint.type},"program":${programJson(paint.program)}}`;
    case PAINT_TYPES.image:
      return `{"type":${paint.type},"image":${imageJson(paint)}}`;
    case PAINT_TYPES.linear:
      return (
        `{"type":${paint.type},"stops":${stopsJson(paint.stops)},"angle_bits":${f32Bits(paint.angle)}` +
        `${transformBitsJson(paint.transform)}}`
      );
    case PAINT_TYPES.angular:
      return (
        `{"type":${paint.type},"stops":${stopsJson(paint.stops)}` +
        `,"center_bits":${pairBitsJson(paint.center)},"angle_bits":${f32Bits(paint.angle)}` +
        `${transformBitsJson(paint.transform)}}`
      );
    default:
      // radial + diamond share the center/radius param shape.
      return (
        `{"type":${paint.type},"stops":${stopsJson(paint.stops)}` +
        `,"center_bits":${pairBitsJson(paint.center)},"radius_bits":${pairBitsJson(paint.radius)}` +
        `${transformBitsJson(paint.transform)}}`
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
  const dashBits = `[${stroke.dash.map(f32Bits).join(',')}]`;
  return (
    `{"visible":${stroke.visible},"blend_mode":${stroke.blendMode}` +
    `,"position":${stroke.position},"cap":${stroke.cap}` +
    `,"opacity_bits":${f32Bits(stroke.opacity)},"width_bits":${f32Bits(stroke.width)}` +
    `,"dash_bits":${dashBits},"dash_phase_bits":${f32Bits(stroke.dashPhase)}` +
    `,"paint":${paintJson(stroke.paint)}}`
  );
}

function effectJson(effect: DecodedEffectV2): string {
  return (
    `{"type":${effect.type},"visible":${effect.visible},"blend_mode":${effect.blendMode}` +
    `,"rgba":${effect.rgba}` +
    `,"offset_bits":${pairBitsJson(effect.offset)},"radius_bits":${f32Bits(effect.radius)}` +
    `,"spread_bits":${f32Bits(effect.spread)}` +
    `${effect.program ? `,"program":${programJson(effect.program)}` : ''}}`
  );
}

function pointsJson(points: DecodedPointsV2): string {
  return (
    `{"start_endpoint":${points.start},"end_endpoint":${points.end}` +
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
    .map(
      (sub) =>
        `{"closed":${sub.closed},"vertices":[${sub.vertices.map(vertexJson).join(',')}]}`,
    )
    .join(',');
  return `{"fill_rule":${path.fillRule},"sub_paths":[${subPaths}]}`;
}

function radialJson(radial: DecodedRadialV2): string {
  return (
    `{"point_count":${radial.pointCount}` +
    `,"inner_ratio_bits":${radial.innerRatio === null ? 'null' : f32Bits(radial.innerRatio)}}`
  );
}

function imageJson(image: DecodedImageV2): string {
  // Mirror the Rust dump's `write_image`: floats as f32 bit patterns, optional
  // blocks as `null` when absent, so the two dumps byte-match.
  const adjustBits =
    image.adjust !== null ? `[${image.adjust.map(f32Bits).join(',')}]` : 'null';
  const cropBits =
    image.crop !== null ? `[${image.crop.map(f32Bits).join(',')}]` : 'null';
  const tileScaleBits =
    image.tileScale !== null ? `${f32Bits(image.tileScale)}` : 'null';
  return (
    `{"asset_id":${image.assetId},"fit":${image.fit}` +
    `,"adjust_bits":${adjustBits},"crop_bits":${cropBits},"tile_scale_bits":${tileScaleBits}` +
    `${image.pixelated ? ',"pixelated":true' : ''}}`
  );
}

function spanJson(span: DecodedSpanV2): string {
  return (
    `{"font_id":${span.fontId},"pm_start":${span.pmStart}` +
    `,"font_size_bits":${f32Bits(span.fontSize)},"font_weight":${span.fontWeight}` +
    `,"fills":[${span.fills.map(fillJson).join(',')}]` +
    `,"letter_spacing_bits":${f32Bits(span.letterSpacing)},"letter_spacing_unit":${span.letterSpacingUnit}` +
    `,"line_height_bits":${f32Bits(span.lineHeight)},"line_height_unit":${span.lineHeightUnit}` +
    `,"font_style":${span.fontStyle},"text_case":${span.textCase}` +
    `,"text_decoration":${span.textDecoration},"decoration_style":${span.decorationStyle}` +
    `,"decoration_color":${span.decorationColor}` +
    `,"decoration_thickness_bits":${f32Bits(span.decorationThickness)}` +
    `,"decoration_offset_bits":${f32Bits(span.decorationOffset)}` +
    `,"text":${JSON.stringify(span.text)}}`
  );
}

function paragraphJson(p: DecodedParagraphV2): string {
  return (
    `{"text_align":${p.textAlign},"list_style":${p.listStyle}` +
    `,"paragraph_spacing_bits":${f32Bits(p.paragraphSpacing)}` +
    `,"paragraph_indent_bits":${f32Bits(p.paragraphIndent)},"list_level":${p.listLevel}` +
    (p.textWrapStrategy
      ? `,"wrap_strategy":${p.textWrapStrategy === 'balance' ? 1 : 2}`
      : '') +
    `,"spans":[${p.spans.map(spanJson).join(',')}]}`
  );
}

function textJson(text: DecodedTextV2): string {
  return (
    `{"auto_resize":${text.autoResize},"vertical_align":${text.verticalAlign}` +
    `,"text_truncation":${text.textTruncation},"max_lines":${text.maxLines}` +
    `,"paragraphs":[${text.paragraphs.map(paragraphJson).join(',')}]}`
  );
}

/** `[<id|null>,…]` for the ref-def slots, or `null`. Mirrors dump.rs. */
function componentPropRefsJson(refs: (number | null)[] | null): string {
  if (refs === null) return 'null';
  return `[${refs.map((r) => (r === null ? 'null' : `${r}`)).join(',')}]`;
}

/** One componentProps value `{"kind":<byte>,…}`. Mirrors `write_prop_value`. */
function propValueJson(v: DecodedPropValueV2): string {
  switch (v.kind) {
    case PROP_VALUE_BOOL:
      return `{"kind":${PROP_VALUE_BOOL},"bool":${v.bool}}`;
    case PROP_VALUE_TEXT:
      return `{"kind":${PROP_VALUE_TEXT},"text":${JSON.stringify(v.text)}}`;
    default:
      return `{"kind":${PROP_VALUE_REF},"ref":${v.ref}}`;
  }
}

/** `[{"def_id":…,"value":…},…]` for an instance's values, or `null`. */
function componentPropsJson(values: DecodedComponentPropV2[] | null): string {
  if (values === null) return 'null';
  return `[${values
    .map((e) => `{"def_id":${e.defId},"value":${propValueJson(e.value)}}`)
    .join(',')}]`;
}

/**
 * Canonical compact JSON for one v2 shape: CORE keys first, then the paint
 * sections and the ordered child list. Must byte-match Rust's
 * `dump::write_shape_v2`.
 */
function shapeToCanonicalJsonV2(
  pool: DecodedPoolV2,
  s: DecodedShapeV2,
): string {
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
    `,"skew_bits":${f32Bits(s.skew)}` +
    `,"opacity_bits":${f32Bits(s.opacity)}` +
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
    (s.radial != null ? `,"radial":${radialJson(s.radial)}` : '') +
    `,"image":${s.image !== null ? imageJson(s.image) : 'null'}` +
    `,"text":${s.text !== null ? textJson(s.text) : 'null'}` +
    `,"instance_variant":${s.instanceVariant !== null ? s.instanceVariant : 'null'}` +
    `,"component_prop_refs":${componentPropRefsJson(s.componentPropRefs)}` +
    `,"component_props":${componentPropsJson(s.componentProps)}` +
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
