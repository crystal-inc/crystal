import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { sha256 } from '@repo/shared';

export interface CrystalFontAsset {
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly bytes: Uint8Array;
}

export interface CrystalBundle {
  readonly text: string;
  readonly images: ReadonlyMap<string, Uint8Array>;
  readonly fonts: readonly CrystalFontAsset[];
}

export interface CrystalManifest {
  readonly formatVersion: 1;
  readonly design: { readonly sha256: string; readonly byteLength: number };
  readonly images: readonly { readonly key: string; readonly sha256: string; readonly byteLength: number }[];
  readonly fonts: readonly {
    readonly id: string;
    readonly family: string;
    readonly weight: number;
    readonly italic: boolean;
    readonly sha256: string;
    readonly byteLength: number;
  }[];
}

/** Checked against the raw container bytes before `unzipSync` ever inflates them. */
export const MAX_CONTAINER_BYTES = 256 * 1024 * 1024;

const DESIGN = 'design.crystal';
const MANIFEST = 'manifest.json';
const IMAGES = 'assets/images/';
const FONTS = 'assets/fonts/';

/** An image key or font id safe to use as a zip entry name — no path traversal, no separators. */
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,200}$/;

export function pack(bundle: CrystalBundle): Uint8Array {
  const design = strToU8(bundle.text);
  const entries: Record<string, Uint8Array> = { [DESIGN]: design };
  const manifest: CrystalManifest = {
    formatVersion: 1,
    design: { sha256: sha256(design), byteLength: design.byteLength },
    images: [...bundle.images].map(([key, bytes]) => {
      if (!SAFE_KEY.test(key)) throw new Error(`pack: unsafe image key "${key}"`);
      entries[`${IMAGES}${key}`] = bytes;
      return { key, sha256: sha256(bytes), byteLength: bytes.byteLength };
    }),
    fonts: bundle.fonts.map((font) => {
      if (!SAFE_KEY.test(font.id)) throw new Error(`pack: unsafe font id "${font.id}"`);
      entries[`${FONTS}${font.id}`] = font.bytes;
      return {
        id: font.id,
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        sha256: sha256(font.bytes),
        byteLength: font.bytes.byteLength,
      };
    }),
  };
  entries[MANIFEST] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(entries, { level: 6 });
}

export function unpack(
  bytes: Uint8Array,
): { ok: true; bundle: CrystalBundle; manifest: CrystalManifest } | { ok: false; error: string } {
  if (bytes.byteLength > MAX_CONTAINER_BYTES) {
    return { ok: false, error: `container exceeds ${MAX_CONTAINER_BYTES} bytes` };
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch (error) {
    return { ok: false, error: `not a zip container: ${String(error)}` };
  }
  for (const name of Object.keys(entries)) {
    if (name === DESIGN || name === MANIFEST) continue;
    const key = name.startsWith(IMAGES) ? name.slice(IMAGES.length) : name.startsWith(FONTS) ? name.slice(FONTS.length) : null;
    if (key === null || !SAFE_KEY.test(key)) return { ok: false, error: `unexpected entry "${name}"` };
  }
  const manifestBytes = entries[MANIFEST];
  if (!manifestBytes) return { ok: false, error: 'missing manifest.json' };
  let manifest: CrystalManifest;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes)) as CrystalManifest;
  } catch {
    return { ok: false, error: 'manifest.json is not JSON' };
  }
  if (
    manifest.formatVersion !== 1 ||
    !Array.isArray(manifest.images) ||
    !Array.isArray(manifest.fonts) ||
    typeof manifest.design?.sha256 !== 'string'
  ) {
    return { ok: false, error: 'manifest.json has an unsupported shape' };
  }
  const design = entries[DESIGN];
  if (!design) return { ok: false, error: 'missing design.crystal' };
  if (sha256(design) !== manifest.design.sha256 || design.byteLength !== manifest.design.byteLength) {
    return { ok: false, error: 'design.crystal does not match its manifest hash' };
  }
  const images = new Map<string, Uint8Array>();
  for (const image of manifest.images) {
    const data = entries[`${IMAGES}${image.key}`];
    if (!data || sha256(data) !== image.sha256 || data.byteLength !== image.byteLength) {
      return { ok: false, error: `image "${image.key}" is missing or does not match its manifest hash` };
    }
    images.set(image.key, data);
  }
  const fonts: CrystalFontAsset[] = [];
  for (const font of manifest.fonts) {
    const data = entries[`${FONTS}${font.id}`];
    if (!data || sha256(data) !== font.sha256 || data.byteLength !== font.byteLength) {
      return { ok: false, error: `font "${font.id}" is missing or does not match its manifest hash` };
    }
    fonts.push({ id: font.id, family: font.family, weight: font.weight, italic: font.italic, bytes: data });
  }
  return { ok: true, bundle: { text: strFromU8(design), images, fonts }, manifest };
}
