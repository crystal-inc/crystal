/**
 * Pure font-container inspection over `Uint8Array` (no `Buffer`, no wasm): WOFF2 header checks,
 * TrueType/OpenType table-directory validation, `fvar` axis reading and the axis-pin decision.
 * Every function treats its bytes as untrusted and throws on anything malformed.
 */

/** Smallest header any container we read can have (the sfnt offset table). */
const SFNT_HEADER_BYTES = 12;
const WOFF2_HEADER_BYTES = 48;
const TABLE_RECORD_BYTES = 16;
const MAX_TABLES = 4096;
const MAX_FVAR_AXES = 32;
/** harfbuzz pins at most this many axes per instance; more is a malformed request. */
export const MAX_PINNED_AXES = 16;

const TAG_TRUETYPE = 0x00010000;
const TAG_OPENTYPE_CFF = 0x4f54544f; // 'OTTO'
const TAG_WOFF2 = 0x774f4632; // 'wOF2'

/** The weight axis stays editable; every other variation is pinned into the outlines. */
const EDITABLE_AXIS = 'wght';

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

export function isWoff2(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && view(bytes).getUint32(0) === TAG_WOFF2;
}

/**
 * The decoded size a WOFF2 header advertises, after checking the header is self-consistent.
 * Read BEFORE decompressing so a declared bomb never reaches the decoder.
 */
export function woff2DecodedSize(bytes: Uint8Array): number {
  if (!isWoff2(bytes) || bytes.byteLength < WOFF2_HEADER_BYTES)
    throw new Error('Invalid WOFF2 header');
  const data = view(bytes);
  if (data.getUint32(8) !== bytes.byteLength)
    throw new Error('Invalid WOFF2 header');
  const decoded = data.getUint32(16);
  if (decoded < SFNT_HEADER_BYTES) throw new Error('Invalid WOFF2 header');
  return decoded;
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

/** The `fvar` axes of a validated sfnt, keyed by tag; empty for a static font. */
export function readVariationAxes(
  bytes: Uint8Array,
): Record<string, VariationAxis> {
  const data = view(bytes);
  const axes: Record<string, VariationAxis> = {};
  const tables = data.getUint16(4);
  for (let index = 0; index < tables; index++) {
    const entry = SFNT_HEADER_BYTES + index * TABLE_RECORD_BYTES;
    if (ascii(bytes, entry) !== 'fvar') continue;
    const offset = data.getUint32(entry + 8);
    const length = data.getUint32(entry + 12);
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
    break;
  }
  return axes;
}

/** A tag harfbuzz can pin: exactly four printable ASCII characters. */
export function isAxisTag(tag: string): boolean {
  return /^[\x20-\x7e]{4}$/.test(tag);
}

/**
 * Which axes to pin, and where: every requested variation the font actually has, except the
 * editable weight axis, clamped into the font's own range.
 */
export function planAxisPins(
  axes: Readonly<Record<string, VariationAxis>>,
  variations: Readonly<Record<string, number>>,
): Record<string, number> {
  const pins: Record<string, number> = {};
  for (const [tag, axis] of Object.entries(axes)) {
    if (tag === EDITABLE_AXIS || !isAxisTag(tag)) continue;
    const requested = variations[tag];
    if (requested !== undefined && Number.isFinite(requested))
      pins[tag] = Math.min(axis.max, Math.max(axis.min, requested));
  }
  return pins;
}

/** The family name an instanced face publishes: `Family [opsz 32; wdth 90]`, axes sorted. */
export function instancedFamilyName(
  family: string,
  pins: Readonly<Record<string, number>>,
): string {
  const entries = Object.entries(pins).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return family;
  return `${family} [${entries.map(([tag, value]) => `${tag} ${value}`).join('; ')}]`;
}
