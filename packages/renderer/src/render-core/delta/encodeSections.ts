import {
  cropTransformIsIdentity,
  normalizeTextMaxLines,
  type EndpointComponent,
  type ImageComponent,
  type PathComponent,
  type PointsComponent,
  type SubPath,
} from '@repo/engine/nodes';
import {
  IMAGE_ADJUSTMENT_ORDER,
  imageAdjustmentsAreNeutral,
  strokeScalarWidth,
} from '@repo/paint';
import type {
  ColorStop,
  Effect,
  Fill,
  GradientTransform,
  ImageAdjustments,
  ImagePaint,
  ImageScaling,
  Paint,
  RGBA,
  Stroke,
} from '@repo/paint';
import {
  ENDPOINTS,
  AUTO_RESIZE_MODES,
  BLEND_MODES,
  EFFECT_TYPES,
  FILL_RULES,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
  LONG_COUNT,
  IMAGE_FITS,
  LETTER_SPACING_UNITS,
  LINE_HEIGHT_UNITS,
  LIST_STYLES,
  PAINT_TYPES,
  STROKE_CAPS,
  STROKE_POSITIONS,
  TEXT_ALIGNS,
  TEXT_CASES,
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_CONTAINER_OFFSETS,
  TEXT_DECORATIONS,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_PARAGRAPH_OFFSETS,
  TEXT_SPAN_OFFSETS,
  TEXT_SPAN_RECORD_SIZE,
  TEXT_TRUNCATIONS,
  VERTEX_TYPES,
  VERTICAL_ALIGNS,
  RADIAL_RECORD_SIZE,
  RADIAL_OFFSETS,
  RADIAL_FLAG_HAS_INNER_RATIO,
} from '../generated/deltaLayoutV2';
import { DeltaWireRegistry } from './deltaWireRegistry';
import { setWireF32 } from './wireF32';

/**
 * Pure per-section encoders for the v2 delta wire format. Each section item is
 * sized by its `measure*` twin BEFORE the buffer is allocated (two-pass) and
 * written by its `encode*` function, which returns the NEW offset so the
 * caller can chain writes. All multi-byte values are little-endian; DataView
 * needs no alignment, so the layout adds no padding beyond what the wire
 * design declares.
 *
 * Every wire enum (stroke position, endpoints, vertex types, fill rules,
 * image fits, handle flags) comes from the generated `deltaLayoutV2` module:
 * one schema (`delta-v2.json`) feeds both this writer and the Rust reader, so
 * the two sides can't drift.
 */

/**
 * B.1a: COMPONENT-PROPS section wire kinds for one instance VALUE. Must match
 * the Rust reader's `PROP_VALUE_*` in `apply_delta_v2.rs`. `Bool` is the only one
 * the paint walk resolves today; `Text` / `Ref` round-trip for CP-D / CP-E.
 */
const PROP_VALUE_BOOL = 0;
const PROP_VALUE_TEXT = 1;
const PROP_VALUE_REF = 2;

/** Fixed item / block sizes (bytes). */
const FILL_HEADER_SIZE = 8; // visible u8 + blendMode u8 + pad u16 + opacity f32
// visible u8 + blendMode u8 + position u8 + cap u8 + opacity f32 + width f32 +
// phase f32 + dashCount u16 + pad u16 (then dashCount×f32 intervals, then PAINT).
const STROKE_HEADER_SIZE = 20;
// EFFECT record: type u8 + visible u8 + blendMode u8 + pad u8 + rgba u32 + offset f32x2 + radius f32 + spread f32.
// The blendMode byte reuses the former free pad @2, so the record size is unchanged.
const EFFECT_SIZE = 24;
const PATH_VERTEX_SIZE = 28;

// IMAGE ref wire layout (TOKEN, flags-gated). The record grows only for the
// non-default parameters an image actually carries, so a plain image stays 8 B:
//   base 8 B : assetId u32 + fit u8 + flags u8 + _pad u16
//   [ADJUST] 28 B : f32×7 in IMAGE_ADJUSTMENT_ORDER (exposure … shadows)
//   [CROP]   24 B : f32×6 (a 2×3 affine [a, b, tx, c, d, ty]
//   [TILE]    4 B : f32) tileScale
//   PIXELATED     : a flag alone, no block
// Fully loaded = 8 + 28 + 24 + 4 = 64 B. The Rust `parse_image` reads the exact
// same layout, cursor-bounds-checked, landing on body_end.
const IMAGE_REF_BASE_SIZE = 8;
const IMAGE_ADJUST_BLOCK_SIZE = 28;
const IMAGE_CROP_BLOCK_SIZE = 24;
const IMAGE_TILE_BLOCK_SIZE = 4;

const IMAGE_FLAG_ADJUST = 1;
const IMAGE_FLAG_CROP = 2;
const IMAGE_FLAG_TILE = 4;
/** No block of its own: the bit is the whole value. */
const IMAGE_FLAG_PIXELATED = 8;

/** Validated polygon/star parameters carried by one fixed RADIAL record. */
export interface RadialWireData {
  readonly pointCount: number;
  readonly innerRatio?: number;
}

function clampByte(normalized: number): number {
  return Math.max(0, Math.min(255, Math.round(normalized * 255)));
}

/**
 * Guard for a u16 count on the wire. A count above 0xffff would silently truncate
 * in `setUint16` and desync the reader: throw at the write site instead.
 * Returns the count so it can wrap the write expression in place.
 */
export function assertU16Count(count: number, what: string): number {
  if (count > 0xffff) {
    throw new Error(`delta v2: ${what} count ${count} exceeds u16 max (65535)`);
  }
  return count;
}

/** The bytes a list's count takes beyond its header's u16. */
function longCountSize(count: number): number {
  return count < LONG_COUNT ? 0 : 4;
}

/**
 * Write a list's count into the u16 at `field`. One that does not fit goes to
 * `headerEnd` as a u32 instead. Returns where the list starts.
 */
function writeCount(
  view: DataView,
  field: number,
  headerEnd: number,
  count: number,
): number {
  if (count < LONG_COUNT) {
    view.setUint16(field, count, true);
    return headerEnd;
  }
  view.setUint16(field, LONG_COUNT, true);
  view.setUint32(headerEnd, count, true);
  return headerEnd + 4;
}

/** The kinds of list already reported as too long: one line each, not one per frame. */
const reportedLists = new Set<string>();

/**
 * The part of a layer's list that its u16 count can say. No design holds that
 * many fills or gradient stops, but a file can, and refusing one layer's list
 * would stop the whole page: the items past the limit are left out. Measuring and
 * writing both read a list through here, so they agree on its size.
 */
export function carriedList<T>(list: readonly T[], what: string): readonly T[] {
  if (list.length <= 0xffff) return list;
  if (!reportedLists.has(what)) {
    reportedLists.add(what);
    console.warn(
      `[encodeSections] a layer has ${list.length} ${what}, the first 65535 are drawn`,
    );
  }
  return list.slice(0, 0xffff);
}

/**
 * Pack a color as **0xRRGGBBAA** with STRAIGHT alpha: the alpha byte is the
 * color's own `a` channel only. Fill/stroke `opacity` travels as its own f32
 * field and is NEVER premultiplied into this u32.
 */
export function packRgbaStraight(color: RGBA): number {
  return (
    ((clampByte(color.r) << 24) |
      (clampByte(color.g) << 16) |
      (clampByte(color.b) << 8) |
      clampByte(color.a)) >>>
    0
  );
}

/** Map a fill/stroke blend mode byte: absent → 1 (normal), NEVER 0 (pass-through). */
function paintBlendByte(blendMode: Fill['blendMode']): number {
  return BLEND_MODES[blendMode ?? 'normal'];
}

// ---------------------------------------------------------------------------
// PAINT (shared by fill + stroke)
// ---------------------------------------------------------------------------

/**
 * Every gradient body ends with a TRAILING gate: a `hasTransform u8` flag (0/1)
 * and, when set, the 2×3 gradient `transform` as `f32×6`. The gate is appended
 * AFTER the existing per-kind geometry (angle / center / radius), so a
 * transform-LESS gradient adds exactly one flag byte and renders byte-identical
 * to before (the reader takes the identity path). A transform-BEARING gradient
 * follows the flag with 24 bytes. Solid + image paints carry no gate.
 */
const GRADIENT_TRANSFORM_BYTES = 24; // f32 × 6

function measureGradientTransform(
  transform: GradientTransform | undefined,
): number {
  return 1 + (transform ? GRADIENT_TRANSFORM_BYTES : 0);
}

function writeGradientTransform(
  view: DataView,
  off: number,
  transform: GradientTransform | undefined,
): number {
  if (transform === undefined) {
    view.setUint8(off, 0);
    return off + 1;
  }
  view.setUint8(off, 1);
  off += 1;
  for (let i = 0; i < 6; i++) {
    setWireF32(view, off, transform[i]!, true);
    off += 4;
  }
  return off;
}

// ---------------------------------------------------------------------------
// PROGRAM usage payload (shared by program paints and program effects)
// ---------------------------------------------------------------------------

/** programWireId u32 + floatCount u16 + pad u16, then floatCount × f32. */
const PROGRAM_PAYLOAD_HEADER_SIZE = 8;

function measureProgramPayload(knobs: readonly number[]): number {
  return PROGRAM_PAYLOAD_HEADER_SIZE + carriedList(knobs, 'knobs').length * 4;
}

function writeProgramPayload(
  view: DataView,
  off: number,
  programId: string,
  allKnobs: readonly number[],
  registry: DeltaWireRegistry,
): number {
  const knobs = carriedList(allKnobs, 'knobs');
  view.setUint32(off, registry.programIdFor(programId), true);
  view.setUint16(off + 4, knobs.length, true);
  // pad u16 @6 stays zero.
  off += PROGRAM_PAYLOAD_HEADER_SIZE;
  for (const knob of knobs) {
    setWireF32(view, off, knob, true);
    off += 4;
  }
  return off;
}

/**
 * The knobs a paint sends when it is a program, `null` when it is a program
 * the document holds no definition for, `undefined` when it is no program.
 */
function paintProgramKnobs(
  paint: Paint,
  registry: DeltaWireRegistry,
): number[] | null | undefined {
  return paint.type === 'program' ? registry.programKnobs(paint) : undefined;
}

/**
 * Whether a fill/stroke can draw at all. A program usage without a definition
 * keeps its slot (so every other item keeps its engine index) but goes out
 * invisible, with the transparent solid `writePaint` stands in for it.
 */
function paintIsDrawable(paint: Paint, registry: DeltaWireRegistry): boolean {
  return paintProgramKnobs(paint, registry) !== null;
}

function carriedStops(paint: {
  readonly stops: readonly ColorStop[];
}): readonly ColorStop[] {
  return carriedList(paint.stops, 'gradient stops');
}

function measurePaint(paint: Paint, registry: DeltaWireRegistry): number {
  switch (paint.type) {
    case 'solid':
      return 1 + 4; // paintType + rgba
    case 'program': {
      const knobs = paintProgramKnobs(paint, registry);
      // No definition: the transparent solid writePaint stands in with.
      return knobs ? 1 + measureProgramPayload(knobs) : 1 + 4;
    }
    case 'image':
      return 1 + measureImageRef(imagePaintWireInput(paint));
    case 'linear-gradient':
      return (
        1 +
        2 +
        carriedStops(paint).length * 8 +
        4 +
        measureGradientTransform(paint.transform)
      ); // + angle + gate
    case 'radial-gradient':
    case 'diamond-gradient':
      return (
        1 +
        2 +
        carriedStops(paint).length * 8 +
        16 +
        measureGradientTransform(paint.transform)
      ); // + cx, cy, rx, ry + gate
    case 'angular-gradient':
      return (
        1 +
        2 +
        carriedStops(paint).length * 8 +
        12 +
        measureGradientTransform(paint.transform)
      ); // + cx, cy, angle + gate
  }
}

/** Write the gradient stop list (position f32 + straight-alpha rgba u32 each). */
function writeStops(
  view: DataView,
  off: number,
  stops: readonly ColorStop[],
): number {
  for (const stop of stops) {
    setWireF32(view, off, stop.position, true);
    view.setUint32(off + 4, packRgbaStraight(stop.color), true);
    off += 8;
  }
  return off;
}

function writePaint(
  view: DataView,
  off: number,
  paint: Paint,
  registry: DeltaWireRegistry,
): number {
  switch (paint.type) {
    case 'solid':
      view.setUint8(off, PAINT_TYPES.solid);
      view.setUint32(off + 1, packRgbaStraight(paint.color), true);
      return off + 5;
    case 'program': {
      const knobs = paintProgramKnobs(paint, registry);
      if (!knobs) {
        // No definition: a transparent solid holds the slot (see paintIsDrawable).
        view.setUint8(off, PAINT_TYPES.solid);
        view.setUint32(off + 1, 0, true);
        return off + 5;
      }
      view.setUint8(off, PAINT_TYPES.program);
      return writeProgramPayload(
        view,
        off + 1,
        paint.programId,
        knobs,
        registry,
      );
    }
    case 'image':
      view.setUint8(off, PAINT_TYPES.image);
      return encodeImageRef(
        view,
        off + 1,
        registry.assetIdFor(paint.imageHash),
        imagePaintWireInput(paint),
      );
    case 'linear-gradient': {
      view.setUint8(off, PAINT_TYPES.linear);
      view.setUint16(off + 1, carriedStops(paint).length, true);
      off = writeStops(view, off + 3, carriedStops(paint));
      setWireF32(view, off, paint.angle, true);
      return writeGradientTransform(view, off + 4, paint.transform);
    }
    case 'radial-gradient':
    case 'diamond-gradient': {
      view.setUint8(
        off,
        paint.type === 'radial-gradient'
          ? PAINT_TYPES.radial
          : PAINT_TYPES.diamond,
      );
      view.setUint16(off + 1, carriedStops(paint).length, true);
      off = writeStops(view, off + 3, carriedStops(paint));
      setWireF32(view, off, paint.center.x, true);
      setWireF32(view, off + 4, paint.center.y, true);
      setWireF32(view, off + 8, paint.radius.x, true);
      setWireF32(view, off + 12, paint.radius.y, true);
      return writeGradientTransform(view, off + 16, paint.transform);
    }
    case 'angular-gradient': {
      view.setUint8(off, PAINT_TYPES.angular);
      view.setUint16(off + 1, carriedStops(paint).length, true);
      off = writeStops(view, off + 3, carriedStops(paint));
      setWireF32(view, off, paint.center.x, true);
      setWireF32(view, off + 4, paint.center.y, true);
      setWireF32(view, off + 8, paint.angle, true);
      return writeGradientTransform(view, off + 12, paint.transform);
    }
  }
}

// ---------------------------------------------------------------------------
// FILL
// ---------------------------------------------------------------------------

export function measureFill(fill: Fill, registry: DeltaWireRegistry): number {
  return FILL_HEADER_SIZE + measurePaint(fill.paint, registry);
}

export function encodeFill(
  view: DataView,
  off: number,
  fill: Fill,
  registry: DeltaWireRegistry,
): number {
  view.setUint8(
    off,
    fill.visible && paintIsDrawable(fill.paint, registry) ? 1 : 0,
  );
  view.setUint8(off + 1, paintBlendByte(fill.blendMode));
  // _pad u16 @2 stays zero (fresh buffer).
  setWireF32(view, off + 4, fill.opacity, true);
  return writePaint(view, off + FILL_HEADER_SIZE, fill.paint, registry);
}

// ---------------------------------------------------------------------------
// STROKE
// ---------------------------------------------------------------------------

/**
 * One stroke to serialize. A UNIFORM stroke rides the wire exactly as before
 * (scalar `width` @8, per-side flag @18 = 0, no trailing block → byte-identical).
 * A PER-SIDE stroke additionally carries its `[outer, inner]` border contour,
 * the engine's `borderRegion` output, after the paint (flag @18 = 1), so
 * render-core FILLS that even-odd contour instead of Skia-stroking a silhouette.
 * The contour is DERIVED by the serializer (which owns the node box + radii), not
 * stored on the `Stroke`, so per-side geometry stays single-sourced in the engine.
 */
export interface StrokeWireItem {
  stroke: Stroke;
  borderContour?: SubPath[];
}

/** Byte offset (within the stroke header) of the per-side flag: the former _pad. */
const STROKE_PER_SIDE_FLAG_OFFSET = 18;

export function measureStroke(
  item: StrokeWireItem,
  registry: DeltaWireRegistry,
): number {
  const { stroke, borderContour } = item;
  const dashLen = carriedList(stroke.dashPattern ?? [], 'dashes').length;
  let size =
    STROKE_HEADER_SIZE + dashLen * 4 + measurePaint(stroke.paint, registry);
  if (borderContour !== undefined) {
    size += measurePath({ fillRule: 'evenodd', subPaths: borderContour });
  }
  return size;
}

export function encodeStroke(
  view: DataView,
  off: number,
  item: StrokeWireItem,
  registry: DeltaWireRegistry,
): number {
  const { stroke, borderContour } = item;
  view.setUint8(
    off,
    stroke.visible && paintIsDrawable(stroke.paint, registry) ? 1 : 0,
  );
  view.setUint8(off + 1, paintBlendByte(stroke.blendMode));
  view.setUint8(off + 2, STROKE_POSITIONS[stroke.position]);
  // cap @3 (reuses the old _pad byte). Absent → butt.
  view.setUint8(off + 3, STROKE_CAPS[stroke.dashCap ?? 'butt']);
  setWireF32(view, off + 4, stroke.opacity, true);
  // Scalar width @8: the effective single width for ANY scalar consumer (a
  // per-side stroke reduces to its max reach). A per-side stroke ADDITIONALLY
  // carries its border contour after the paint (gated by the flag @18).
  setWireF32(view, off + 8, strokeScalarWidth(stroke.weight), true);
  // Dash: phase f32 @12, dashCount u16 @16, then dashCount×f32 intervals. An
  // absent/empty pattern writes dashCount 0 (solid on the reader).
  setWireF32(view, off + 12, stroke.dashOffset ?? 0, true);
  const dash = carriedList(stroke.dashPattern ?? [], 'dashes');
  view.setUint16(off + 16, dash.length, true);
  // Per-side flag @18 (the former _pad byte → a uniform stroke stays
  // byte-identical); _pad u8 @19 stays zero.
  view.setUint8(
    off + STROKE_PER_SIDE_FLAG_OFFSET,
    borderContour !== undefined ? 1 : 0,
  );
  let intervalOff = off + STROKE_HEADER_SIZE;
  for (const iv of dash) {
    setWireF32(view, intervalOff, iv, true);
    intervalOff += 4;
  }
  let next = writePaint(view, intervalOff, stroke.paint, registry);
  if (borderContour !== undefined) {
    // Reuse the PATH section's exact vertex layout so the Rust reader tessellates
    // the same even-odd contour render-core fills (the fill happens in sub-task 4).
    next = encodePath(view, next, {
      fillRule: 'evenodd',
      subPaths: borderContour,
    });
  }
  return next;
}

// ---------------------------------------------------------------------------
// EFFECT
// ---------------------------------------------------------------------------

export function measureEffect(
  effect: Effect,
  registry: DeltaWireRegistry,
): number {
  if (effect.type !== 'program') return EFFECT_SIZE;
  const knobs = registry.programKnobs(effect);
  // No definition: the header alone, as an invisible no-op (see encodeEffect).
  return knobs ? EFFECT_SIZE + measureProgramPayload(knobs) : EFFECT_SIZE;
}

/**
 * A program effect is the 24-byte header (type, visibility, normal blend, the
 * rest zero) followed by its program payload. One whose program the document
 * does not define keeps its slot (so every other effect keeps its engine
 * index) as an invisible zero-radius blur, which draws and reaches nothing.
 */
export function encodeEffect(
  view: DataView,
  off: number,
  effect: Effect,
  registry: DeltaWireRegistry,
): number {
  if (effect.type === 'program') {
    const knobs = registry.programKnobs(effect);
    view.setUint8(off, knobs ? EFFECT_TYPES.program : EFFECT_TYPES.blur);
    view.setUint8(off + 1, knobs && effect.visible ? 1 : 0);
    view.setUint8(off + 2, paintBlendByte(undefined));
    // rgba, offset, radius and spread stay zero (fresh buffer).
    if (!knobs) return off + EFFECT_SIZE;
    return writeProgramPayload(
      view,
      off + EFFECT_SIZE,
      effect.programId,
      knobs,
      registry,
    );
  }
  view.setUint8(off, EFFECT_TYPES[effect.type]);
  view.setUint8(off + 1, effect.visible ? 1 : 0);
  // blendMode @2 (same absent→normal mapping fills/strokes use); _pad u8 @3 stays zero.
  view.setUint8(off + 2, paintBlendByte(effect.blendMode));
  view.setUint32(
    off + 4,
    effect.color !== undefined ? packRgbaStraight(effect.color) : 0,
    true,
  );
  setWireF32(view, off + 8, effect.offset?.x ?? 0, true);
  setWireF32(view, off + 12, effect.offset?.y ?? 0, true);
  setWireF32(view, off + 16, effect.radius, true);
  setWireF32(view, off + 20, effect.spread ?? 0, true);
  return off + EFFECT_SIZE;
}

// ---------------------------------------------------------------------------
// POINTS (line / arrow): whole section incl. count + endpoints
// ---------------------------------------------------------------------------

export function measurePoints(points: PointsComponent): number {
  const { length } = points.points;
  // count u16 + endpoints u8×2 + (x,y) f32 pairs
  return 4 + longCountSize(length) + length * 8;
}

export function encodePoints(
  view: DataView,
  off: number,
  points: PointsComponent,
  endpoints: EndpointComponent | undefined,
): number {
  view.setUint8(off + 2, ENDPOINTS[endpoints?.start ?? 'none']);
  view.setUint8(off + 3, ENDPOINTS[endpoints?.end ?? 'none']);
  off = writeCount(view, off, off + 4, points.points.length);
  for (const [x, y] of points.points) {
    setWireF32(view, off, x, true);
    setWireF32(view, off + 4, y, true);
    off += 8;
  }
  return off;
}

// ---------------------------------------------------------------------------
// PATH: whole section incl. fillRule + sub-path headers
// ---------------------------------------------------------------------------

export function measurePath(path: PathComponent): number {
  let size = 4 + longCountSize(path.subPaths.length); // fillRule u8 + pad u8 + subPathCount u16
  for (const { vertices } of path.subPaths) {
    // closed u8 + pad u8 + vertexCount u16
    size +=
      4 + longCountSize(vertices.length) + vertices.length * PATH_VERTEX_SIZE;
  }
  return size;
}

export function encodePath(
  view: DataView,
  off: number,
  path: PathComponent,
): number {
  view.setUint8(off, FILL_RULES[path.fillRule]);
  // _pad u8 @1 stays zero.
  off = writeCount(view, off + 2, off + 4, path.subPaths.length);
  for (const sub of path.subPaths) {
    view.setUint8(off, sub.closed ? 1 : 0);
    // _pad u8 @1 stays zero.
    off = writeCount(view, off + 2, off + 4, sub.vertices.length);
    for (const v of sub.vertices) {
      setWireF32(view, off, v.x, true);
      setWireF32(view, off + 4, v.y, true);
      setWireF32(view, off + 8, v.handleIn?.x ?? 0, true);
      setWireF32(view, off + 12, v.handleIn?.y ?? 0, true);
      setWireF32(view, off + 16, v.handleOut?.x ?? 0, true);
      setWireF32(view, off + 20, v.handleOut?.y ?? 0, true);
      view.setUint8(off + 24, VERTEX_TYPES[v.vertexType]);
      let handleFlags = 0;
      if (v.handleIn !== null) handleFlags |= HANDLE_FLAG_IN;
      if (v.handleOut !== null) handleFlags |= HANDLE_FLAG_OUT;
      view.setUint8(off + 25, handleFlags);
      // _pad u8x2 @26 stays zero.
      off += PATH_VERTEX_SIZE;
    }
  }
  return off;
}

// ---------------------------------------------------------------------------
// RADIAL: one fixed schema-owned record
// ---------------------------------------------------------------------------

export function measureRadial(_radial: RadialWireData): number {
  return RADIAL_RECORD_SIZE;
}

export function encodeRadial(
  view: DataView,
  off: number,
  radial: RadialWireData,
): number {
  view.setUint16(off + RADIAL_OFFSETS.pointCount, radial.pointCount, true);
  if (radial.innerRatio !== undefined) {
    view.setUint8(off + RADIAL_OFFSETS.flags, RADIAL_FLAG_HAS_INNER_RATIO);
    setWireF32(view, off + RADIAL_OFFSETS.innerRatio, radial.innerRatio, true);
  }
  return off + RADIAL_RECORD_SIZE;
}

// ---------------------------------------------------------------------------
// IMAGE: asset reference only. By design, image bytes cross via the SEPARATE
// asset channel (register_asset), NOT this delta wire: only the assetId is in
// the wire record.
// ---------------------------------------------------------------------------

/**
 * The flags byte for an image's OPTIONAL blocks: one bit each for a non-neutral
 * tone adjust, a real (non-identity) crop under `crop` fit, and a non-default
 * tile scale under `tile` fit. Crop/tile bits are tied to their fit mode so a
 * stale crop matrix left on a `cover` image never rides the wire. Shared by
 * `measureImageRef` + `encodeImageRef` so the two-pass size + write agree.
 */
interface ImageRefWireInput {
  fit: ImageComponent['fit'];
  adjustments?: ImageAdjustments;
  cropTransform?: readonly [number, number, number, number, number, number];
  tileScale?: number;
  scaling?: ImageScaling;
}

const IMAGE_PAINT_FIT: Record<ImagePaint['scaleMode'], ImageComponent['fit']> =
  {
    fill: 'fill',
    fit: 'contain',
    crop: 'crop',
    tile: 'tile',
  };

function imagePaintWireInput(paint: ImagePaint): ImageRefWireInput {
  return {
    fit: IMAGE_PAINT_FIT[paint.scaleMode],
    adjustments: paint.adjustments,
    cropTransform: paint.cropTransform,
    tileScale: paint.tileScale,
    scaling: paint.scaling,
  };
}

function imageRefFlags(image: ImageRefWireInput): number {
  let flags = 0;
  if (!imageAdjustmentsAreNeutral(image.adjustments))
    flags |= IMAGE_FLAG_ADJUST;
  if (
    image.fit === 'crop' &&
    image.cropTransform !== undefined &&
    !cropTransformIsIdentity(image.cropTransform)
  ) {
    flags |= IMAGE_FLAG_CROP;
  }
  if (
    image.fit === 'tile' &&
    image.tileScale !== undefined &&
    image.tileScale !== 1
  ) {
    flags |= IMAGE_FLAG_TILE;
  }
  if (image.scaling === 'pixelated') flags |= IMAGE_FLAG_PIXELATED;
  return flags;
}

export function measureImageRef(image: ImageRefWireInput): number {
  const flags = imageRefFlags(image);
  let size = IMAGE_REF_BASE_SIZE;
  if (flags & IMAGE_FLAG_ADJUST) size += IMAGE_ADJUST_BLOCK_SIZE;
  if (flags & IMAGE_FLAG_CROP) size += IMAGE_CROP_BLOCK_SIZE;
  if (flags & IMAGE_FLAG_TILE) size += IMAGE_TILE_BLOCK_SIZE;
  return size;
}

export function encodeImageRef(
  view: DataView,
  off: number,
  assetId: number,
  image: ImageRefWireInput,
): number {
  const flags = imageRefFlags(image);
  view.setUint32(off, assetId, true);
  // The generated IMAGE_FITS enum carries all five fits (crop=3, tile=4): no local table.
  view.setUint8(off + 4, IMAGE_FITS[image.fit]);
  view.setUint8(off + 5, flags);
  // _pad u16 @6 stays zero.
  let p = off + IMAGE_REF_BASE_SIZE;

  if (flags & IMAGE_FLAG_ADJUST) {
    // adjustments is present + non-neutral when the flag is set.
    const a = image.adjustments!;
    for (const k of IMAGE_ADJUSTMENT_ORDER) {
      setWireF32(view, p, a[k], true);
      p += 4;
    }
  }
  if (flags & IMAGE_FLAG_CROP) {
    const [a, b, tx, c, d, ty] = image.cropTransform!;
    setWireF32(view, p, a, true);
    setWireF32(view, p + 4, b, true);
    setWireF32(view, p + 8, tx, true);
    setWireF32(view, p + 12, c, true);
    setWireF32(view, p + 16, d, true);
    setWireF32(view, p + 20, ty, true);
    p += IMAGE_CROP_BLOCK_SIZE;
  }
  if (flags & IMAGE_FLAG_TILE) {
    setWireF32(view, p, image.tileScale!, true);
    p += IMAGE_TILE_BLOCK_SIZE;
  }
  return p;
}

// ---------------------------------------------------------------------------
// TEXT: flat doc → container header + per-paragraph [header + N span records]
// + ONE trailing UTF-8 blob the spans index into via [runningOffset, +byteLen).
//
// The shape carried here is FLAT (`FlatTextDoc`): the serializer flattens a
// text node's `Y.XmlFragment` (PM-JSON) into this before measure/encode, so
// the wire writer never touches ProseMirror/Yjs. The span text is encoded ONCE
// in the trailing blob; each span record stores only `byteLen` (its slice
// length): the reader rebuilds each span's `[start, start+byteLen)` window by
// accumulating byteLens in span order, exactly the order written here.
// ---------------------------------------------------------------------------

/** Decoration-style sub-enum: local to text (not in the shared enum maps). */
const DECORATION_STYLES = { solid: 0, wavy: 1, dotted: 2, dashed: 3 } as const;

export interface FlatTextSpan {
  fontId: number;
  /** Resolved authoring metadata; not encoded (fontId is the wire identity). */
  fontFamily?: string;
  /** Source PM position (code-unit) of this span's first character. */
  pmStart: number;
  text: string;
  fontSize: number;
  fontWeight: number;
  fills: readonly Fill[];
  letterSpacing: number;
  letterSpacingUnit: 'px' | 'percent';
  lineHeight: number;
  lineHeightUnit: 'auto' | 'px' | 'percent';
  fontStyle: 'normal' | 'italic';
  textCase: 'none' | 'upper' | 'lower' | 'title' | 'small-caps';
  textDecoration: 'none' | 'underline' | 'strike' | 'underline-strike';
  decorationStyle: 'solid' | 'wavy' | 'dotted' | 'dashed' | null;
  /** 0xRRGGBBAA straight, or null to inherit from the run color. */
  decorationColor: number | null;
  decorationThickness: number | null;
  decorationOffset: number | null;
}

export interface FlatTextParagraph {
  textAlign: 'left' | 'center' | 'right' | 'justify';
  textWrapStrategy?: 'wrap' | 'balance' | 'pretty';
  listStyle:
    | 'none'
    | 'dot'
    | 'dash'
    | 'circle'
    | 'decimal'
    | 'lower-alpha'
    | 'upper-alpha'
    | 'lower-roman'
    | 'upper-roman';
  paragraphSpacing: number;
  paragraphIndent: number;
  listLevel: number;
  spans: FlatTextSpan[];
}

export interface FlatTextDoc {
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
  verticalAlign: 'top' | 'middle' | 'bottom';
  textTruncation: 'none' | 'ending';
  maxLines: number | null;
  paragraphs: FlatTextParagraph[];
}

/** UTF-8 byte length of a string (shared encoder; node + browser have it). */
const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

/** A span's own fills: count u16 + the fill records. */
function measureTextFills(
  span: FlatTextSpan,
  registry: DeltaWireRegistry,
): number {
  let size = 2;
  for (const fill of carriedList(span.fills, 'text fills'))
    size += measureFill(fill, registry);
  return size;
}

export function measureText(
  doc: FlatTextDoc,
  registry: DeltaWireRegistry = new DeltaWireRegistry(),
): number {
  let size = TEXT_CONTAINER_HEADER_SIZE + longCountSize(doc.paragraphs.length);
  for (const paragraph of doc.paragraphs) {
    size +=
      TEXT_PARAGRAPH_HEADER_SIZE +
      longCountSize(paragraph.spans.length) +
      paragraph.spans.length * TEXT_SPAN_RECORD_SIZE;
    for (const span of paragraph.spans)
      size += utf8ByteLength(span.text) + measureTextFills(span, registry);
  }
  return size;
}

export function encodeText(
  view: DataView,
  off: number,
  doc: FlatTextDoc,
  registry: DeltaWireRegistry = new DeltaWireRegistry(),
): number {
  const start = off;

  // Container header.
  view.setUint8(
    off + TEXT_CONTAINER_OFFSETS.autoResize,
    AUTO_RESIZE_MODES[doc.autoResize],
  );
  view.setUint8(
    off + TEXT_CONTAINER_OFFSETS.verticalAlign,
    VERTICAL_ALIGNS[doc.verticalAlign],
  );
  view.setUint8(
    off + TEXT_CONTAINER_OFFSETS.textTruncation,
    TEXT_TRUNCATIONS[doc.textTruncation],
  );
  // _pad u8 @3 stays zero.
  view.setInt32(
    off + TEXT_CONTAINER_OFFSETS.maxLines,
    normalizeTextMaxLines(doc.maxLines) ?? -1,
    true,
  );
  // _pad2 u16 @10 stays zero.
  off = writeCount(
    view,
    off + TEXT_CONTAINER_OFFSETS.paragraphCount,
    off + TEXT_CONTAINER_HEADER_SIZE,
    doc.paragraphs.length,
  );

  // The trailing blob starts after EVERY paragraph header + span record. Track
  // the running blob offset (relative to `start`) so each span record carries
  // its slice length while the bytes accumulate at the tail.
  let blobOff =
    off -
    start +
    doc.paragraphs.reduce(
      (n, p) =>
        n +
        TEXT_PARAGRAPH_HEADER_SIZE +
        longCountSize(p.spans.length) +
        p.spans.reduce(
          (sum, span) =>
            sum + TEXT_SPAN_RECORD_SIZE + measureTextFills(span, registry),
          0,
        ),
      0,
    );
  blobOff += start; // back to absolute

  for (const paragraph of doc.paragraphs) {
    view.setUint8(
      off + TEXT_PARAGRAPH_OFFSETS.textAlign,
      TEXT_ALIGNS[paragraph.textAlign],
    );
    view.setUint8(
      off + TEXT_PARAGRAPH_OFFSETS.listStyle,
      LIST_STYLES[paragraph.listStyle],
    );
    setWireF32(
      view,
      off + TEXT_PARAGRAPH_OFFSETS.paragraphSpacing,
      paragraph.paragraphSpacing,
      true,
    );
    setWireF32(
      view,
      off + TEXT_PARAGRAPH_OFFSETS.paragraphIndent,
      paragraph.paragraphIndent,
      true,
    );
    view.setUint16(
      off + TEXT_PARAGRAPH_OFFSETS.listLevel,
      paragraph.listLevel,
      true,
    );
    view.setUint16(
      off + TEXT_PARAGRAPH_OFFSETS.flags,
      paragraph.textWrapStrategy === 'balance'
        ? 1
        : paragraph.textWrapStrategy === 'pretty'
          ? 2
          : 0,
      true,
    );
    off = writeCount(
      view,
      off + TEXT_PARAGRAPH_OFFSETS.spanCount,
      off + TEXT_PARAGRAPH_HEADER_SIZE,
      paragraph.spans.length,
    );

    for (const span of paragraph.spans) {
      const bytes = utf8Encoder.encode(span.text);
      view.setUint32(off + TEXT_SPAN_OFFSETS.fontId, span.fontId, true);
      view.setUint32(off + TEXT_SPAN_OFFSETS.pmStart, span.pmStart, true);
      view.setUint32(off + TEXT_SPAN_OFFSETS.byteLen, bytes.length, true);
      setWireF32(view, off + TEXT_SPAN_OFFSETS.fontSize, span.fontSize, true);
      view.setUint32(off + TEXT_SPAN_OFFSETS.fontWeight, span.fontWeight, true);
      view.setUint32(
        off + TEXT_SPAN_OFFSETS.fillsByteLength,
        measureTextFills(span, registry),
        true,
      );
      setWireF32(
        view,
        off + TEXT_SPAN_OFFSETS.letterSpacing,
        span.letterSpacing,
        true,
      );
      setWireF32(
        view,
        off + TEXT_SPAN_OFFSETS.lineHeight,
        span.lineHeight,
        true,
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.lineHeightUnit,
        LINE_HEIGHT_UNITS[span.lineHeightUnit],
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.letterSpacingUnit,
        LETTER_SPACING_UNITS[span.letterSpacingUnit],
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.fontStyle,
        span.fontStyle === 'italic' ? 1 : 0,
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.textCase,
        TEXT_CASES[span.textCase],
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.textDecoration,
        TEXT_DECORATIONS[span.textDecoration],
      );
      view.setUint8(
        off + TEXT_SPAN_OFFSETS.decorationStyle,
        span.decorationStyle !== null
          ? DECORATION_STYLES[span.decorationStyle]
          : 0,
      );
      // _pad u16 @38 stays zero.
      view.setUint32(
        off + TEXT_SPAN_OFFSETS.decorationColor,
        span.decorationColor !== null ? span.decorationColor >>> 0 : 0,
        true,
      );
      setWireF32(
        view,
        off + TEXT_SPAN_OFFSETS.decorationThickness,
        span.decorationThickness ?? 0,
        true,
      );
      setWireF32(
        view,
        off + TEXT_SPAN_OFFSETS.decorationOffset,
        span.decorationOffset ?? 0,
        true,
      );
      off += TEXT_SPAN_RECORD_SIZE;
      const fills = carriedList(span.fills, 'text fills');
      view.setUint16(off, fills.length, true);
      off += 2;
      for (const fill of fills) off = encodeFill(view, off, fill, registry);

      // Append the span's UTF-8 bytes into the trailing blob region.
      for (let i = 0; i < bytes.length; i++)
        view.setUint8(blobOff + i, bytes[i] as number);
      blobOff += bytes.length;
    }
  }

  // `off` is now at the start of the blob; `blobOff` is at its end (= total).
  return blobOff;
}

// ---------------------------------------------------------------------------
// COMPONENT PROPS (B.1a + CP-E); dispatched on the node's role:
//   * INSTANCE → a REFS PREFIX (`[visible, characters, mainComponent] u32×3`,
//     0 = unbound: its `componentPropertyReferences`, so a NESTED instance can
//     bind its `mainComponent` to an outer's INSTANCE_SWAP def) FOLLOWED BY its
//     `componentProperties` VALUES: count u16, then per value `defId u32 + kind
//     u8 + payload` (bool → u8; text → len u32 + UTF-8 bytes; ref → target u32).
//     An OUTER instance carries a `0,0,0` refs prefix. Def-ids are interned to
//     u32 by the serializer BEFORE this pure encoder runs (like fontIds).
//   * variant-CHILD → its `componentPropertyReferences` ONLY: the same three
//     interned def-ids `[visible, characters, mainComponent] u32×3`.
//
// The reader dispatches on `Kind::Instance` (the instance role adds the values
// after the shared refs prefix), so the two shapes share ONE section bit (128).
// `bool` drives B.1a visibility; `ref` drives CP-E instance-swap; `text` rides
// for CP-D.
// ---------------------------------------------------------------------------

/** One instance component-property value, def-id ALREADY interned to u32. */
export type FlatPropValue =
  | { kind: 'bool'; value: boolean }
  | { kind: 'text'; text: string }
  | { kind: 'ref'; target: number };

export type FlatComponentProps =
  // A variant-child: just its three ref def-ids.
  | { role: 'refs'; visible: number; characters: number; mainComponent: number }
  // An instance: the refs prefix (its own `componentPropertyReferences`, all
  // `0` for an outer instance) THEN its `componentProperties` values.
  | {
      role: 'instance';
      visible: number;
      characters: number;
      mainComponent: number;
      values: { defId: number; value: FlatPropValue }[];
    };

function measurePropValue(value: FlatPropValue): number {
  switch (value.kind) {
    case 'bool':
      return 1;
    case 'ref':
      return 4;
    case 'text':
      return 4 + utf8ByteLength(value.text);
  }
}

export function measureComponentProps(cp: FlatComponentProps): number {
  if (cp.role === 'refs') return 12; // visible + characters + mainComponent u32×3
  // instance: 12 (refs prefix) + 2 (count) + Σ (defId u32 + kind u8 + payload)
  let size = 12 + 2;
  for (const { value } of carriedList(cp.values, 'component properties'))
    size += 4 + 1 + measurePropValue(value);
  return size;
}

/** Write the three ref def-ids (u32×3). Shared by both roles. */
function encodeRefs(
  view: DataView,
  off: number,
  cp: FlatComponentProps,
): number {
  view.setUint32(off, cp.visible >>> 0, true);
  view.setUint32(off + 4, cp.characters >>> 0, true);
  view.setUint32(off + 8, cp.mainComponent >>> 0, true);
  return off + 12;
}

export function encodeComponentProps(
  view: DataView,
  off: number,
  cp: FlatComponentProps,
): number {
  off = encodeRefs(view, off, cp);
  if (cp.role === 'refs') return off;
  // instance role: the values follow the refs prefix.
  const values = carriedList(cp.values, 'component properties');
  view.setUint16(off, values.length, true);
  off += 2;
  for (const { defId, value } of values) {
    view.setUint32(off, defId >>> 0, true);
    off += 4;
    switch (value.kind) {
      case 'bool':
        view.setUint8(off, PROP_VALUE_BOOL);
        view.setUint8(off + 1, value.value ? 1 : 0);
        off += 2;
        break;
      case 'ref':
        view.setUint8(off, PROP_VALUE_REF);
        view.setUint32(off + 1, value.target >>> 0, true);
        off += 5;
        break;
      case 'text': {
        view.setUint8(off, PROP_VALUE_TEXT);
        off += 1;
        const bytes = utf8Encoder.encode(value.text);
        view.setUint32(off, bytes.length, true);
        off += 4;
        for (let i = 0; i < bytes.length; i++)
          view.setUint8(off + i, bytes[i] as number);
        off += bytes.length;
        break;
      }
    }
  }
  return off;
}
