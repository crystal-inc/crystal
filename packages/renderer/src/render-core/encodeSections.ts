import type {
  ArrowheadComponent,
  ImageComponent,
  PathComponent,
  PointsComponent,
} from '@repo/engine/nodes';
import type { ColorStop, Effect, Fill, Paint, RGBA, Stroke } from '@repo/paint';
import { BLEND_MODES, EFFECT_TYPES, PAINT_TYPES } from './generated/deltaLayoutV2';

/**
 * Pure per-section encoders for the v2 delta wire format. Each section item is
 * sized by its `measure*` twin BEFORE the buffer is allocated (two-pass, like
 * the v1 serializer) and written by its `encode*` function, which returns the
 * NEW offset so the caller can chain writes. All multi-byte values are
 * little-endian; DataView needs no alignment, so the layout adds no padding
 * beyond what the wire design declares.
 *
 * The wire enums below (stroke position, arrowheads, vertex types, fill rules,
 * image fits) are hand-written here per the v2 plan — the Rust reader (task
 * A.3) mirrors them.
 */

export const STROKE_POSITIONS = { center: 0, inside: 1, outside: 2 } as const;
export const ARROWHEADS = { none: 0, arrow: 1, circle: 2 } as const;
export const VERTEX_TYPES = { straight: 0, mirrored: 1, asymmetric: 2, disconnected: 3 } as const;
export const FILL_RULES = { nonzero: 0, evenodd: 1 } as const;
export const IMAGE_FITS = { fill: 0, contain: 1, cover: 2 } as const;

export const HANDLE_FLAG_IN = 0b01;
export const HANDLE_FLAG_OUT = 0b10;

/** Fixed item / block sizes (bytes). */
const FILL_HEADER_SIZE = 8; // visible u8 + blendMode u8 + pad u16 + opacity f32
const STROKE_HEADER_SIZE = 12; // visible u8 + blendMode u8 + position u8 + pad u8 + opacity f32 + width f32
const EFFECT_SIZE = 24;
const PATH_VERTEX_SIZE = 28;
const IMAGE_REF_SIZE = 8;

function clampByte(normalized: number): number {
  return Math.max(0, Math.min(255, Math.round(normalized * 255)));
}

/**
 * Guard for every u16 count on the wire (section items, gradient stops,
 * points, sub-paths, vertices). A count above 0xffff would silently truncate
 * in `setUint16` and desync the reader — throw at the write site instead.
 * Returns the count so it can wrap the write expression in place.
 */
export function assertU16Count(count: number, what: string): number {
  if (count > 0xffff) {
    throw new Error(`delta v2: ${what} count ${count} exceeds u16 max (65535)`);
  }
  return count;
}

/**
 * Pack a color as **0xRRGGBBAA** with STRAIGHT alpha — the alpha byte is the
 * color's own `a` channel only. Fill/stroke `opacity` travels as its own f32
 * field and is NEVER premultiplied into this u32 (unlike the v1 packer).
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

/** Map a fill/stroke blend mode byte — absent → 1 (normal), NEVER 0 (pass-through). */
function paintBlendByte(blendMode: Fill['blendMode']): number {
  return BLEND_MODES[blendMode ?? 'normal'];
}

// ---------------------------------------------------------------------------
// PAINT (shared by fill + stroke)
// ---------------------------------------------------------------------------

function measurePaint(paint: Paint): number {
  switch (paint.type) {
    case 'solid':
      return 1 + 4; // paintType + rgba
    case 'linear-gradient':
      return 1 + 2 + paint.stops.length * 8 + 4; // + angle
    case 'radial-gradient':
    case 'diamond-gradient':
      return 1 + 2 + paint.stops.length * 8 + 16; // + cx, cy, rx, ry
    case 'angular-gradient':
      return 1 + 2 + paint.stops.length * 8 + 12; // + cx, cy, angle
  }
}

/** Write the gradient stop list (position f32 + straight-alpha rgba u32 each). */
function writeStops(view: DataView, off: number, stops: readonly ColorStop[]): number {
  for (const stop of stops) {
    view.setFloat32(off, stop.position, true);
    view.setUint32(off + 4, packRgbaStraight(stop.color), true);
    off += 8;
  }
  return off;
}

function writePaint(view: DataView, off: number, paint: Paint): number {
  switch (paint.type) {
    case 'solid':
      view.setUint8(off, PAINT_TYPES.solid);
      view.setUint32(off + 1, packRgbaStraight(paint.color), true);
      return off + 5;
    case 'linear-gradient': {
      view.setUint8(off, PAINT_TYPES.linear);
      view.setUint16(off + 1, assertU16Count(paint.stops.length, 'gradient stop'), true);
      off = writeStops(view, off + 3, paint.stops);
      view.setFloat32(off, paint.angle, true);
      return off + 4;
    }
    case 'radial-gradient':
    case 'diamond-gradient': {
      view.setUint8(off, paint.type === 'radial-gradient' ? PAINT_TYPES.radial : PAINT_TYPES.diamond);
      view.setUint16(off + 1, assertU16Count(paint.stops.length, 'gradient stop'), true);
      off = writeStops(view, off + 3, paint.stops);
      view.setFloat32(off, paint.center.x, true);
      view.setFloat32(off + 4, paint.center.y, true);
      view.setFloat32(off + 8, paint.radius.x, true);
      view.setFloat32(off + 12, paint.radius.y, true);
      return off + 16;
    }
    case 'angular-gradient': {
      view.setUint8(off, PAINT_TYPES.angular);
      view.setUint16(off + 1, assertU16Count(paint.stops.length, 'gradient stop'), true);
      off = writeStops(view, off + 3, paint.stops);
      view.setFloat32(off, paint.center.x, true);
      view.setFloat32(off + 4, paint.center.y, true);
      view.setFloat32(off + 8, paint.angle, true);
      return off + 12;
    }
  }
}

// ---------------------------------------------------------------------------
// FILL
// ---------------------------------------------------------------------------

export function measureFill(fill: Fill): number {
  return FILL_HEADER_SIZE + measurePaint(fill.paint);
}

export function encodeFill(view: DataView, off: number, fill: Fill): number {
  view.setUint8(off, fill.visible ? 1 : 0);
  view.setUint8(off + 1, paintBlendByte(fill.blendMode));
  // _pad u16 @2 stays zero (fresh buffer).
  view.setFloat32(off + 4, fill.opacity, true);
  return writePaint(view, off + FILL_HEADER_SIZE, fill.paint);
}

// ---------------------------------------------------------------------------
// STROKE
// ---------------------------------------------------------------------------

export function measureStroke(stroke: Stroke): number {
  return STROKE_HEADER_SIZE + measurePaint(stroke.paint);
}

export function encodeStroke(view: DataView, off: number, stroke: Stroke): number {
  view.setUint8(off, stroke.visible ? 1 : 0);
  view.setUint8(off + 1, paintBlendByte(stroke.blendMode));
  view.setUint8(off + 2, STROKE_POSITIONS[stroke.position]);
  // _pad u8 @3 stays zero.
  view.setFloat32(off + 4, stroke.opacity, true);
  view.setFloat32(off + 8, stroke.width, true);
  return writePaint(view, off + STROKE_HEADER_SIZE, stroke.paint);
}

// ---------------------------------------------------------------------------
// EFFECT
// ---------------------------------------------------------------------------

export function measureEffect(_effect: Effect): number {
  return EFFECT_SIZE;
}

export function encodeEffect(view: DataView, off: number, effect: Effect): number {
  view.setUint8(off, EFFECT_TYPES[effect.type]);
  view.setUint8(off + 1, effect.visible ? 1 : 0);
  // _pad u16 @2 stays zero.
  view.setUint32(off + 4, effect.color !== undefined ? packRgbaStraight(effect.color) : 0, true);
  view.setFloat32(off + 8, effect.offset?.x ?? 0, true);
  view.setFloat32(off + 12, effect.offset?.y ?? 0, true);
  view.setFloat32(off + 16, effect.radius, true);
  view.setFloat32(off + 20, effect.spread ?? 0, true);
  return off + EFFECT_SIZE;
}

// ---------------------------------------------------------------------------
// POINTS (line / arrow) — whole section incl. count + arrowheads
// ---------------------------------------------------------------------------

export function measurePoints(points: PointsComponent): number {
  return 4 + points.points.length * 8; // count u16 + arrowheads u8×2 + (x,y) f32 pairs
}

export function encodePoints(
  view: DataView,
  off: number,
  points: PointsComponent,
  arrowheads: ArrowheadComponent | undefined,
): number {
  view.setUint16(off, assertU16Count(points.points.length, 'point'), true);
  view.setUint8(off + 2, ARROWHEADS[arrowheads?.startArrowhead ?? 'none']);
  view.setUint8(off + 3, ARROWHEADS[arrowheads?.endArrowhead ?? 'none']);
  off += 4;
  for (const [x, y] of points.points) {
    view.setFloat32(off, x, true);
    view.setFloat32(off + 4, y, true);
    off += 8;
  }
  return off;
}

// ---------------------------------------------------------------------------
// PATH — whole section incl. fillRule + sub-path headers
// ---------------------------------------------------------------------------

export function measurePath(path: PathComponent): number {
  let size = 4; // fillRule u8 + pad u8 + subPathCount u16
  for (const sub of path.subPaths) {
    size += 4 + sub.vertices.length * PATH_VERTEX_SIZE; // closed u8 + pad u8 + vertexCount u16
  }
  return size;
}

export function encodePath(view: DataView, off: number, path: PathComponent): number {
  view.setUint8(off, FILL_RULES[path.fillRule]);
  // _pad u8 @1 stays zero.
  view.setUint16(off + 2, assertU16Count(path.subPaths.length, 'subPath'), true);
  off += 4;
  for (const sub of path.subPaths) {
    view.setUint8(off, sub.closed ? 1 : 0);
    // _pad u8 @1 stays zero.
    view.setUint16(off + 2, assertU16Count(sub.vertices.length, 'vertex'), true);
    off += 4;
    for (const v of sub.vertices) {
      view.setFloat32(off, v.x, true);
      view.setFloat32(off + 4, v.y, true);
      view.setFloat32(off + 8, v.handleIn?.x ?? 0, true);
      view.setFloat32(off + 12, v.handleIn?.y ?? 0, true);
      view.setFloat32(off + 16, v.handleOut?.x ?? 0, true);
      view.setFloat32(off + 20, v.handleOut?.y ?? 0, true);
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
// IMAGE — asset reference only (bytes transfer is task C.5)
// ---------------------------------------------------------------------------

export function measureImageRef(_image: ImageComponent): number {
  return IMAGE_REF_SIZE;
}

export function encodeImageRef(
  view: DataView,
  off: number,
  assetId: number,
  fit: ImageComponent['fit'],
): number {
  view.setUint32(off, assetId, true);
  view.setUint8(off + 4, IMAGE_FITS[fit]);
  // _pad u8x3 @5 stays zero.
  return off + IMAGE_REF_SIZE;
}
