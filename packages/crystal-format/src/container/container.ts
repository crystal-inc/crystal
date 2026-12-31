import {
  strFromU8,
  strToU8,
  unzipSync,
  zipSync,
  type Zippable,
} from 'fflate';
import { IMPORT_ARCHIVE_LIMITS, sha256 } from '@repo/shared';
import type {
  WorkspaceFontMetadata,
  WorkspaceFontResource,
} from '@repo/workspace';

export type CrystalFontAsset = Readonly<WorkspaceFontResource>;

export interface CrystalBundle {
  readonly text: string;
  readonly images: ReadonlyMap<string, Uint8Array>;
  readonly fonts: readonly CrystalFontAsset[];
}

export interface CrystalManifest {
  readonly formatVersion: 1;
  readonly design: { readonly sha256: string; readonly byteLength: number };
  readonly images: readonly {
    readonly key: string;
    readonly sha256: string;
    readonly byteLength: number;
  }[];
  readonly fonts: readonly (Readonly<WorkspaceFontMetadata> & {
    readonly sha256: string;
    readonly byteLength: number;
  })[];
}

function fontMetadata(
  font: Readonly<WorkspaceFontMetadata>,
): Readonly<WorkspaceFontMetadata> {
  return {
    id: font.id,
    family: font.family,
    weight: font.weight,
    italic: font.italic,
    ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
    ...(font.unicodeRanges === undefined
      ? {}
      : { unicodeRanges: font.unicodeRanges }),
    ...(font.axes === undefined ? {} : { axes: font.axes }),
    ...(font.bundled === undefined ? {} : { bundled: font.bundled }),
    ...(font.isFallback === undefined ? {} : { isFallback: font.isFallback }),
  };
}

/** Checked against the raw container bytes before `unzipSync` ever inflates them. */
export const MAX_CONTAINER_BYTES = 256 * 1024 * 1024;

/**
 * Per-entry decompressed-size cap enforced by `unzipSync`'s `filter`, before any bytes for
 * that entry are inflated, fflate hands the filter the entry's declared `originalSize` from
 * the zip's local header. An entry over this cap (or one that would push the running
 * decompressed total over `MAX_CONTAINER_BYTES`) is never inflated at all, which is what
 * makes this a real bound against a zip bomb rather than a check performed after the damage
 * is done. Matches the engine's resource-bundle limits in spirit.
 */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

const DESIGN = 'design.crystal';
const MANIFEST = 'manifest.json';
const IMAGES = 'assets/images/';
const FONTS = 'assets/fonts/';

/** An image key or font id safe to use as a zip entry name: no path traversal, no separators. */
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,200}$/;

export function isSafeAssetKey(key: string): boolean {
  return SAFE_KEY.test(key);
}

/**
 * Whether the bytes are a picture or font format that is already compressed
 * (JPEG, PNG, GIF, WebP, AVIF, HEIC, WOFF2). Deflating one again takes most
 * of an export's time and saves about nothing.
 */
function isCompressed(bytes: Uint8Array): boolean {
  const tag = (at: number) =>
    String.fromCharCode(...bytes.subarray(at, at + 4));
  return (
    (bytes[0] === 0xff && bytes[1] === 0xd8) ||
    tag(0) === '\x89PNG' ||
    tag(0) === 'GIF8' ||
    tag(0) === 'wOF2' ||
    (tag(0) === 'RIFF' && tag(8) === 'WEBP') ||
    tag(4) === 'ftyp'
  );
}

export function pack(bundle: CrystalBundle): Uint8Array {
  const design = strToU8(bundle.text);
  const entries: Zippable = {};
  const fits = entrySizeBudget(MAX_ENTRY_BYTES, MAX_CONTAINER_BYTES);
  const addEntry = (name: string, bytes: Uint8Array) => {
    if (!fits(bytes.byteLength))
      throw new Error(`pack: "${name}" exceeds the .crystal size limit`);
    entries[name] = isCompressed(bytes) ? [bytes, { level: 0 }] : bytes;
  };
  addEntry(DESIGN, design);
  const manifest: CrystalManifest = {
    formatVersion: 1,
    design: { sha256: sha256(design), byteLength: design.byteLength },
    images: [...bundle.images].map(([key, bytes]) => {
      if (!isSafeAssetKey(key))
        throw new Error(`pack: unsafe image key "${key}"`);
      addEntry(`${IMAGES}${key}`, bytes);
      return { key, sha256: sha256(bytes), byteLength: bytes.byteLength };
    }),
    fonts: bundle.fonts.map((font) => {
      if (!isSafeAssetKey(font.id))
        throw new Error(`pack: unsafe font id "${font.id}"`);
      addEntry(`${FONTS}${font.id}`, font.bytes);
      return {
        ...fontMetadata(font),
        sha256: sha256(font.bytes),
        byteLength: font.bytes.byteLength,
      };
    }),
  };
  addEntry(MANIFEST, strToU8(JSON.stringify(manifest, null, 2)));
  const file = zipSync(entries, { level: 6 });
  if (file.byteLength > MAX_CONTAINER_BYTES)
    throw new Error(`pack: container exceeds ${MAX_CONTAINER_BYTES} bytes`);
  return file;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isManifestImage(
  value: unknown,
): value is CrystalManifest['images'][number] {
  return (
    isRecord(value) &&
    typeof value.key === 'string' &&
    isSafeAssetKey(value.key) &&
    typeof value.sha256 === 'string' &&
    isFiniteNonNegativeInteger(value.byteLength)
  );
}

function isManifestFont(
  value: unknown,
): value is CrystalManifest['fonts'][number] {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    isSafeAssetKey(value.id) &&
    typeof value.family === 'string' &&
    typeof value.weight === 'number' &&
    Number.isFinite(value.weight) &&
    typeof value.italic === 'boolean' &&
    (value.subsetTag === undefined || typeof value.subsetTag === 'string') &&
    (value.unicodeRanges === undefined ||
      (Array.isArray(value.unicodeRanges) &&
        value.unicodeRanges.every(
          (range: unknown) =>
            Array.isArray(range) &&
            range.length === 2 &&
            isFiniteNonNegativeInteger(range[0]) &&
            isFiniteNonNegativeInteger(range[1]) &&
            range[0] <= range[1] &&
            range[1] <= 0x10ffff,
        ))) &&
    (value.axes === undefined ||
      (isRecord(value.axes) &&
        Object.entries(value.axes).every(
          ([tag, coordinate]) =>
            /^[\x20-\x7e]{4}$/.test(tag) &&
            typeof coordinate === 'number' &&
            Number.isFinite(coordinate),
        ))) &&
    (value.bundled === undefined || typeof value.bundled === 'boolean') &&
    (value.isFallback === undefined || typeof value.isFallback === 'boolean') &&
    typeof value.sha256 === 'string' &&
    isFiniteNonNegativeInteger(value.byteLength)
  );
}

/**
 * Structural validation of an untrusted, already-parsed `manifest.json` value. Every field a
 * downstream read relies on (`.formatVersion`, `.design.sha256`, `.images[i].key`, …) is
 * checked to actually be present and of the right type BEFORE any of those reads happen: a
 * hostile manifest (`null`, `{ images: [null] }`, a wrong `formatVersion`, …) is rejected
 * here rather than thrown from deep inside the read path.
 */
function isManifest(value: unknown): value is CrystalManifest {
  if (!isRecord(value)) return false;
  if (value.formatVersion !== 1) return false;
  const design = value.design;
  if (
    !isRecord(design) ||
    typeof design.sha256 !== 'string' ||
    !isFiniteNonNegativeInteger(design.byteLength)
  )
    return false;
  if (!Array.isArray(value.images) || !value.images.every(isManifestImage))
    return false;
  if (!Array.isArray(value.fonts) || !value.fonts.every(isManifestFont))
    return false;
  return true;
}

// The writer and reader use the same uncompressed entry and total limits.
function entrySizeBudget(maxEntryBytes: number, maxTotalBytes: number) {
  let total = 0;
  return (size: number) => {
    if (
      !Number.isFinite(size) ||
      size < 0 ||
      size > maxEntryBytes ||
      total + size > maxTotalBytes
    )
      return false;
    total += size;
    return true;
  };
}

/** Why a container was refused: over a size limit, or not a valid container. */
export type UnpackFailure = {
  ok: false;
  reason: 'too-large' | 'invalid';
  error: string;
};

export interface UnpackOptions {
  /** Overrides `MAX_ENTRY_BYTES` for this call: tests use this to exercise the cap cheaply. */
  readonly maxEntryBytes?: number;
  /** Only the file importer opts in. Keep v1 exports and other readers within their existing contract. */
  readonly forImport?: boolean;
}

function unpackChecked(
  bytes: Uint8Array,
  maxEntryBytes: number,
  forImport: boolean,
):
  | { ok: true; bundle: CrystalBundle; manifest: CrystalManifest }
  | UnpackFailure
  | { ok: false; error: string } {
  let entries: Record<string, Uint8Array>;
  let oversized: string | null = null;
  try {
    const fits = entrySizeBudget(
      maxEntryBytes,
      forImport
        ? IMPORT_ARCHIVE_LIMITS.maxTotalExpandedBytes
        : MAX_CONTAINER_BYTES,
    );
    entries = unzipSync(bytes, {
      filter: (entry) => {
        // Apply the ratio guard to newly admitted large entries. Highly
        // repetitive designs that fit the released v1 reader remain valid.
        if (oversized !== null) return false;
        if (
          fits(entry.originalSize) &&
          (!forImport ||
            entry.originalSize <= MAX_ENTRY_BYTES ||
            entry.originalSize <=
              entry.size * IMPORT_ARCHIVE_LIMITS.maxCompressionRatio)
        )
          return true;
        oversized ??= entry.name;
        return false;
      },
    });
  } catch (error) {
    return { ok: false, error: `not a zip container: ${String(error)}` };
  }
  if (oversized !== null)
    return {
      ok: false,
      reason: 'too-large',
      error: `entry "${oversized}" exceeds the .crystal size limit`,
    };
  for (const name of Object.keys(entries)) {
    if (name === DESIGN || name === MANIFEST) continue;
    const key = name.startsWith(IMAGES)
      ? name.slice(IMAGES.length)
      : name.startsWith(FONTS)
        ? name.slice(FONTS.length)
        : null;
    if (key === null || !isSafeAssetKey(key))
      return { ok: false, error: `unexpected entry "${name}"` };
  }
  const manifestBytes = entries[MANIFEST];
  if (!manifestBytes) return { ok: false, error: 'missing manifest.json' };
  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    return { ok: false, error: 'manifest.json is not JSON' };
  }
  if (!isManifest(parsedManifest))
    return { ok: false, error: 'manifest.json has an unsupported shape' };
  const manifest = parsedManifest;

  // The zip and the manifest must agree in both directions: every asset entry the zip
  // carries must be one the manifest actually lists, or a payload smuggled in under a
  // safe-looking key would silently ride along unverified.
  const expectedImageKeys = new Set(manifest.images.map((image) => image.key));
  const expectedFontIds = new Set(manifest.fonts.map((font) => font.id));
  for (const name of Object.keys(entries)) {
    if (name === DESIGN || name === MANIFEST) continue;
    if (
      name.startsWith(IMAGES) &&
      !expectedImageKeys.has(name.slice(IMAGES.length))
    ) {
      return { ok: false, error: `unexpected entry "${name}"` };
    }
    if (
      name.startsWith(FONTS) &&
      !expectedFontIds.has(name.slice(FONTS.length))
    ) {
      return { ok: false, error: `unexpected entry "${name}"` };
    }
  }

  const design = entries[DESIGN];
  if (!design) return { ok: false, error: 'missing design.crystal' };
  if (
    sha256(design) !== manifest.design.sha256 ||
    design.byteLength !== manifest.design.byteLength
  ) {
    return {
      ok: false,
      error: 'design.crystal does not match its manifest hash',
    };
  }
  const images = new Map<string, Uint8Array>();
  for (const image of manifest.images) {
    const data = entries[`${IMAGES}${image.key}`];
    if (
      !data ||
      sha256(data) !== image.sha256 ||
      data.byteLength !== image.byteLength
    ) {
      return {
        ok: false,
        error: `image "${image.key}" is missing or does not match its manifest hash`,
      };
    }
    images.set(image.key, data);
  }
  const fonts: CrystalFontAsset[] = [];
  for (const font of manifest.fonts) {
    const data = entries[`${FONTS}${font.id}`];
    if (
      !data ||
      sha256(data) !== font.sha256 ||
      data.byteLength !== font.byteLength
    ) {
      return {
        ok: false,
        error: `font "${font.id}" is missing or does not match its manifest hash`,
      };
    }
    fonts.push({ ...fontMetadata(font), bytes: data });
  }
  return {
    ok: true,
    bundle: { text: strFromU8(design), images, fonts },
    manifest,
  };
}

export function unpack(
  bytes: Uint8Array,
  options?: UnpackOptions,
):
  | { ok: true; bundle: CrystalBundle; manifest: CrystalManifest }
  | UnpackFailure {
  const forImport = options?.forImport === true;
  const inputLimit = forImport
    ? IMPORT_ARCHIVE_LIMITS.maxInputBytes
    : MAX_CONTAINER_BYTES;
  if (bytes.byteLength > inputLimit) {
    return {
      ok: false,
      reason: 'too-large',
      error: `container exceeds ${inputLimit} bytes`,
    };
  }
  // Structural guarantee of the `{ ok: false }` contract: every step below reads an
  // untrusted zip and an untrusted, attacker-controlled `manifest.json`. `isManifest` and
  // the per-field checks are meant to catch every hostile shape, but this backstop is what
  // turns "meant to" into a guarantee: an oversight in validation degrades to a rejected
  // container instead of a thrown exception reaching the caller.
  try {
    const result = unpackChecked(
      bytes,
      options?.maxEntryBytes ??
        (forImport
          ? IMPORT_ARCHIVE_LIMITS.maxEntryExpandedBytes
          : MAX_ENTRY_BYTES),
      forImport,
    );
    return result.ok || 'reason' in result
      ? result
      : { ...result, reason: 'invalid' };
  } catch (error) {
    return {
      ok: false,
      reason: 'invalid',
      error: `malformed container: ${String(error)}`,
    };
  }
}
