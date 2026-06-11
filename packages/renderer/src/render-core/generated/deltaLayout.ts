// GENERATED — edit schema/delta-v1.json

// Magic 'GLZD' bytes read little-endian as a u32.
export const DELTA_MAGIC_LE = 0x445a4c47;
export const DELTA_MAGIC_BYTES: readonly number[] = [0x47, 0x4c, 0x5a, 0x44];
export const DELTA_VERSION = 1;

export const HEADER_SIZE = 12;
export const RECORD_TAG_SIZE = 4;
export const UPSERT_SIZE = 56;
export const REMOVE_SIZE = 4;

export const OPS = {
  UPSERT: 1,
  REMOVE: 2,
  REORDER: 3,
} as const;

export const KINDS = {
  rect: 1,
  frame: 2,
} as const;

// Flag-mask bits, derived from the schema's `bits` declarations (1 << index).
export const HEADER_FLAGS = {
  BULK: 0x01,
} as const;
export const UPSERT_FLAGS = {
  VISIBLE: 0x01,
  CLIP_CONTENT: 0x02,
} as const;

// Offsets relative to the start of the UPSERT body (after the 4 B tag).
export const OFFSETS = {
  id: 0,
  parent: 4,
  kind: 8,
  flags: 9,
  _pad: 10,
  x: 12,
  y: 16,
  w: 20,
  h: 24,
  rotation: 28,
  opacity: 32,
  fillRgba: 36,
  cornerRadius: 40,
} as const;

export interface UpsertRecord {
  id: number;
  parent: number;
  kind: number;
  flags: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  fillRgba: number;
  cornerRadius: [number, number, number, number];
}

/** Write the 12 B header at `off`. Little-endian. */
export function writeHeader(
  view: DataView,
  off: number,
  header: { count: number; flags: number },
): void {
  view.setUint8(off + 0, 0x47);
  view.setUint8(off + 1, 0x4c);
  view.setUint8(off + 2, 0x5a);
  view.setUint8(off + 3, 0x44);
  view.setUint16(off + 4, DELTA_VERSION, true);
  view.setUint32(off + 6, header.count, true);
  view.setUint16(off + 10, header.flags, true);
}

/** Write an UPSERT body (56 B) at `off`. Little-endian. */
export function writeUpsert(view: DataView, off: number, rec: UpsertRecord): void {
  view.setUint32(off + OFFSETS.id, rec.id, true);
  view.setUint32(off + OFFSETS.parent, rec.parent, true);
  view.setUint8(off + OFFSETS.kind, rec.kind);
  view.setUint8(off + OFFSETS.flags, rec.flags);
  view.setFloat32(off + OFFSETS.x, rec.x, true);
  view.setFloat32(off + OFFSETS.y, rec.y, true);
  view.setFloat32(off + OFFSETS.w, rec.w, true);
  view.setFloat32(off + OFFSETS.h, rec.h, true);
  view.setFloat32(off + OFFSETS.rotation, rec.rotation, true);
  view.setFloat32(off + OFFSETS.opacity, rec.opacity, true);
  view.setUint32(off + OFFSETS.fillRgba, rec.fillRgba, true);
  view.setFloat32(off + OFFSETS.cornerRadius + 0, rec.cornerRadius[0], true);
  view.setFloat32(off + OFFSETS.cornerRadius + 4, rec.cornerRadius[1], true);
  view.setFloat32(off + OFFSETS.cornerRadius + 8, rec.cornerRadius[2], true);
  view.setFloat32(off + OFFSETS.cornerRadius + 12, rec.cornerRadius[3], true);
}
