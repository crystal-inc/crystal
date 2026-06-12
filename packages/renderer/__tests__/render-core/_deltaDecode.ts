/**
 * TS-side mirror of the Rust reader (`apply_delta` + `ShapesPool`) plus the
 * canonical JSON dump. Used by the cross-language fixture generator and the
 * delta invariant test.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec — matching the repo convention).
 *
 * The whole point: this decoder applies the EXACT same pool/cascade rules the
 * Rust `ShapesPool` does (BULK clear, upsert-or-update, recursive remove,
 * forward-referenced parents), so the canonical dump it produces from a buffer
 * is identical to what Rust's `dump_json` produces from the same bytes. Floats
 * are emitted as f32 BITS (never decimals) — bulletproof against f32/f64
 * decimal-formatting divergence.
 */

import {
  HEADER_SIZE,
  RECORD_TAG_SIZE,
  UPSERT_SIZE,
  REMOVE_SIZE,
  OFFSETS,
  OPS,
  HEADER_FLAGS,
  KINDS,
  UPSERT_FLAGS,
  DELTA_VERSION,
  DELTA_MAGIC_LE,
} from '../../src/render-core/generated/deltaLayout';

/** Lowercase kind string, keyed by the numeric kind byte (inverse of KINDS). */
const KIND_NAME_BY_BYTE: Record<number, string> = Object.fromEntries(
  Object.entries(KINDS).map(([name, byte]) => [byte, name]),
);

/** A decoded shape — mirror of the Rust `Shape` struct. */
export interface DecodedShape {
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
  fillRgba: number;
  cornerRadius: [number, number, number, number];
}

/**
 * Flat shape pool mirroring `packages/render-core/src/scene/shapes_pool.rs`.
 * parent-link + `byParent` index; recursive remove; forward-referenced parents.
 */
export class DecodedPool {
  private readonly shapes = new Map<number, DecodedShape>();
  private readonly byParent = new Map<number, number[]>();

  upsert(shape: DecodedShape): void {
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

  clear(): void {
    this.shapes.clear();
    this.byParent.clear();
  }

  /** Live shape ids, ascending — the canonical dump order. */
  sortedIds(): number[] {
    return [...this.shapes.keys()].sort((a, b) => a - b);
  }

  get(id: number): DecodedShape | undefined {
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

/** Apply a single delta buffer onto `pool` (BULK clears first). */
export function applyDeltaToPool(pool: DecodedPool, buf: ArrayBuffer): void {
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== DELTA_MAGIC_LE) {
    throw new Error(`unexpected delta magic 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== DELTA_VERSION) {
    throw new Error(`unexpected delta version ${version}`);
  }
  const count = view.getUint32(6, true);
  const flags = view.getUint16(10, true);
  if ((flags & HEADER_FLAGS.BULK) !== 0) pool.clear();

  let cursor = HEADER_SIZE;
  for (let i = 0; i < count; i++) {
    const op = view.getUint8(cursor);
    const bodyOff = cursor + RECORD_TAG_SIZE;
    if (op === OPS.UPSERT) {
      pool.upsert(decodeUpsert(view, bodyOff));
      cursor = bodyOff + UPSERT_SIZE;
    } else if (op === OPS.REMOVE) {
      pool.remove(view.getUint32(bodyOff, true));
      cursor = bodyOff + REMOVE_SIZE;
    } else {
      throw new Error(`unknown op ${op}`);
    }
  }
}

function decodeUpsert(view: DataView, off: number): DecodedShape {
  const kindByte = view.getUint8(off + OFFSETS.kind);
  const kind = KIND_NAME_BY_BYTE[kindByte];
  if (kind === undefined) throw new Error(`unknown kind ${kindByte}`);
  const flags = view.getUint8(off + OFFSETS.flags);
  return {
    id: view.getUint32(off + OFFSETS.id, true),
    parent: view.getUint32(off + OFFSETS.parent, true),
    kind,
    x: view.getFloat32(off + OFFSETS.x, true),
    y: view.getFloat32(off + OFFSETS.y, true),
    w: view.getFloat32(off + OFFSETS.w, true),
    h: view.getFloat32(off + OFFSETS.h, true),
    rotation: view.getFloat32(off + OFFSETS.rotation, true),
    opacity: view.getFloat32(off + OFFSETS.opacity, true),
    visible: (flags & UPSERT_FLAGS.VISIBLE) !== 0,
    clipContent: (flags & UPSERT_FLAGS.CLIP_CONTENT) !== 0,
    fillRgba: view.getUint32(off + OFFSETS.fillRgba, true),
    cornerRadius: [
      view.getFloat32(off + OFFSETS.cornerRadius + 0, true),
      view.getFloat32(off + OFFSETS.cornerRadius + 4, true),
      view.getFloat32(off + OFFSETS.cornerRadius + 8, true),
      view.getFloat32(off + OFFSETS.cornerRadius + 12, true),
    ],
  };
}

/** Reinterpret an f32 value as its unsigned 32-bit bit pattern. */
export function f32Bits(value: number): number {
  return new DataView(Float32Array.of(value).buffer).getUint32(0, true);
}

/**
 * Canonical compact JSON for one shape — keys in the FIXED order, no spaces.
 * Must byte-match Rust's `dump::write_shape`.
 */
function shapeToCanonicalJson(s: DecodedShape): string {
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
    `,"corner_radius_bits":[${f32Bits(cr[0])},${f32Bits(cr[1])},${f32Bits(cr[2])},${f32Bits(cr[3])}]}`
  );
}

/** Canonical compact JSON array of a pool, sorted ascending by id. */
export function dumpPoolJson(pool: DecodedPool): string {
  const parts = pool.sortedIds().map((id) => shapeToCanonicalJson(pool.get(id) as DecodedShape));
  return `[${parts.join(',')}]`;
}

/** Convenience: decode a sequence of buffers into a pool, then dump it. */
export function dumpBuffersJson(buffers: readonly ArrayBuffer[]): string {
  const pool = new DecodedPool();
  for (const buf of buffers) applyDeltaToPool(pool, buf);
  return dumpPoolJson(pool);
}
