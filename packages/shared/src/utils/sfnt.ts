/**
 * Pure TrueType/OpenType (sfnt) inspection over `Uint8Array`: table-directory
 * validation, `fvar` axis reading and the OS/2 weight class. `validateSfnt` and
 * `readVariationAxes` treat their bytes as untrusted and throw on anything
 * malformed; `inspectFontFace` is the non-throwing summary for callers that
 * must decide from bytes they did not produce (stored document faces).
 */

/** Smallest header any container we read can have (the sfnt offset table). */
const SFNT_HEADER_BYTES = 12;
const TABLE_RECORD_BYTES = 16;
const MAX_TABLES = 4096;
const MAX_FVAR_AXES = 32;
/** `usWeightClass` sits at byte 4 of every OS/2 table version. */
const OS2_WEIGHT_CLASS_END = 6;

const TAG_TRUETYPE = 0x00010000;
const TAG_OPENTYPE_CFF = 0x4f54544f; // 'OTTO'

export interface VariationAxis {
  min: number;
  default: number;
  max: number;
}

export type SfntFormat = 'ttf' | 'otf';

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function ascii(bytes: Uint8Array, start: number): string {
  return String.fromCharCode(
    bytes[start]!,
    bytes[start + 1]!,
    bytes[start + 2]!,
    bytes[start + 3]!,
  );
}

/**
 * Validates a TrueType/OpenType offset table and every table's bounds; returns its flavour.
 * Only these two containers are renderer-ready, so anything else is rejected.
 */
export function validateSfnt(bytes: Uint8Array): SfntFormat {
  if (bytes.byteLength < SFNT_HEADER_BYTES)
    throw new Error('Invalid source font header');
  const data = view(bytes);
  const tag = data.getUint32(0);
  if (tag !== TAG_TRUETYPE && tag !== TAG_OPENTYPE_CFF)
    throw new Error('Unsupported source font container');
  const tables = data.getUint16(4);
  if (
    tables === 0 ||
    tables > MAX_TABLES ||
    SFNT_HEADER_BYTES + tables * TABLE_RECORD_BYTES > bytes.byteLength
  )
    throw new Error('Invalid source font table directory');
  for (let index = 0; index < tables; index++) {
    const entry = SFNT_HEADER_BYTES + index * TABLE_RECORD_BYTES;
    const offset = data.getUint32(entry + 8);
    const length = data.getUint32(entry + 12);
    if (offset > bytes.byteLength || length > bytes.byteLength - offset)
      throw new Error('Invalid source font table bounds');
  }
  return tag === TAG_OPENTYPE_CFF ? 'otf' : 'ttf';
}

/** Offset and length of a table in a validated sfnt, or `null` when absent. */
function findTable(
  bytes: Uint8Array,
  tag: string,
): { offset: number; length: number } | null {
  const data = view(bytes);
  const tables = data.getUint16(4);
  for (let index = 0; index < tables; index++) {
    const entry = SFNT_HEADER_BYTES + index * TABLE_RECORD_BYTES;
    if (ascii(bytes, entry) !== tag) continue;
    return {
      offset: data.getUint32(entry + 8),
      length: data.getUint32(entry + 12),
    };
  }
  return null;
}

/** The `fvar` axes of a validated sfnt, keyed by tag; empty for a static font. */
export function readVariationAxes(
  bytes: Uint8Array,
): Record<string, VariationAxis> {
  const data = view(bytes);
  const axes: Record<string, VariationAxis> = {};
  const table = findTable(bytes, 'fvar');
  if (!table) return axes;
  const { offset, length } = table;
  if (length < 16 || offset + length > bytes.byteLength)
    throw new Error('Invalid variation table');
  const start = data.getUint16(offset + 4);
  const count = data.getUint16(offset + 8);
  const size = data.getUint16(offset + 10);
  if (count > MAX_FVAR_AXES || size < 20 || start + count * size > length)
    throw new Error('Invalid variation axes');
  for (let axis = 0; axis < count; axis++) {
    const at = offset + start + axis * size;
    axes[ascii(bytes, at)] = {
      min: data.getInt32(at + 4) / 65536,
      default: data.getInt32(at + 8) / 65536,
      max: data.getInt32(at + 12) / 65536,
    };
  }
  return axes;
}

/** The OS/2 `usWeightClass` of a validated sfnt, or `null` without an OS/2 table. */
export function readWeightClass(bytes: Uint8Array): number | null {
  const table = findTable(bytes, 'OS/2');
  if (!table) return null;
  if (
    table.length < OS2_WEIGHT_CLASS_END ||
    table.offset + table.length > bytes.byteLength
  )
    throw new Error('Invalid OS/2 table');
  return view(bytes).getUint16(table.offset + 4);
}

/** What a face's own bytes say about the weights it can draw. */
export interface FontFaceFacts {
  /** The `fvar` `wght` axis: one binary draws this range of weights. `null` for a static face. */
  readonly weightAxis: VariationAxis | null;
  /** OS/2 `usWeightClass` (for a variable face, its default instance), when present. */
  readonly weightClass: number | null;
}

/**
 * Facts about a TrueType/OpenType face, or `null` when the bytes are not a
 * readable sfnt (another container, or malformed). Never throws.
 */
export function inspectFontFace(bytes: Uint8Array): FontFaceFacts | null {
  try {
    validateSfnt(bytes);
    return {
      weightAxis: readVariationAxes(bytes).wght ?? null,
      weightClass: readWeightClass(bytes),
    };
  } catch {
    return null;
  }
}
