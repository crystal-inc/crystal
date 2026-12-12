import type { VariationAxis } from '@repo/shared';

/**
 * Pure font-container inspection over `Uint8Array` (no `Buffer`, no wasm): WOFF2 header checks
 * and the axis-pin decision. sfnt table reading (`validateSfnt`, `readVariationAxes`) is
 * `@repo/shared`'s. Every function treats its bytes as untrusted and throws on anything malformed.
 */

const WOFF2_HEADER_BYTES = 48;
/** Smallest decoded sfnt a WOFF2 header may advertise (the sfnt offset table). */
const SFNT_HEADER_BYTES = 12;
/** harfbuzz pins at most this many axes per instance; more is a malformed request. */
export const MAX_PINNED_AXES = 16;

const TAG_WOFF2 = 0x774f4632; // 'wOF2'

/** The weight axis stays editable; every other variation is pinned into the outlines. */
const EDITABLE_AXIS = 'wght';

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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
