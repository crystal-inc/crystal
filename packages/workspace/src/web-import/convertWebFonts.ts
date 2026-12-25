import {
  MAX_WEB_IMPORT_FONT_BYTES,
  MAX_WEB_IMPORT_FONT_RECORDS,
  type WebImportFontAsset,
} from '@repo/api-contracts';
import type { SourceImportFont } from '@repo/engine/import';
import { decodeDataUrl, sha256 } from '@repo/shared';
import {
  createCatalogFontResolver,
  firstFontFamily,
  type FontFamilyResolver,
} from './fontFamily';

interface FontBody {
  bytes: Uint8Array;
  hash: string;
}

/** Bind text to exact source bytes under a stable identity, isolated from same-name catalogue fonts. */
export function convertWebFonts(
  captured: readonly WebImportFontAsset[],
  fallback: FontFamilyResolver = firstFontFamily,
): { fonts: SourceImportFont[]; resolveFontFamily: FontFamilyResolver } {
  if (captured.length > MAX_WEB_IMPORT_FONT_RECORDS)
    throw new Error('Web import exceeds the font resource count budget');
  const groups = new Map<
    string,
    {
      family: string;
      faces: Map<string, { source: WebImportFontAsset; body: FontBody }>;
    }
  >();
  const bodiesByUrl = new Map<string, FontBody>();
  const bodiesByHash = new Map<string, FontBody>();
  let totalBytes = 0;
  for (const source of captured) {
    let body = bodiesByUrl.get(source.dataUrl);
    if (!body) {
      if (source.dataUrl.length > 6_670_000)
        throw new Error('Web font exceeds the encoded resource budget');
      const decoded = decodeDataUrl(source.dataUrl);
      if (!decoded.ok)
        throw new Error(
          `Invalid web font for ${source.family}: ${decoded.reason}`,
        );
      const bytes = decoded.bytes;
      if (!bytes?.byteLength || bytes.byteLength > MAX_WEB_IMPORT_FONT_BYTES)
        throw new Error(
          `Web font bytes are invalid or too large for ${source.family}`,
        );
      const hash = sha256(bytes);
      body = bodiesByHash.get(hash);
      if (!body) {
        totalBytes += bytes.byteLength;
        if (totalBytes > 50_000_000)
          throw new Error('Web fonts exceed the combined resource budget');
        body = { bytes, hash };
        bodiesByHash.set(hash, body);
      }
      bodiesByUrl.set(source.dataUrl, body);
    }
    const family = firstFontFamily(source.family);
    const key = family.toLowerCase();
    const group = groups.get(key) ?? { family, faces: new Map() };
    groups.set(key, group);
    const tuple = `${source.weight}:${source.italic ? 1 : 0}`;
    const existing = group.faces.get(tuple);
    if (existing && existing.body !== body)
      throw new Error(
        `Conflicting exact web font bytes for ${family} ${tuple}`,
      );
    group.faces.set(tuple, { source, body });
  }
  const aliases = new Map<string, string>();
  const fonts: SourceImportFont[] = [];
  for (const [key, group] of groups) {
    const identity = sha256(
      JSON.stringify({
        family: key,
        faces: [...group.faces]
          .map(([tuple, face]) => ({ tuple, hash: face.body.hash }))
          .sort((a, b) => a.tuple.localeCompare(b.tuple)),
      }),
    );
    const family = `${group.family.slice(0, 220)} [web ${identity.slice(0, 8)}]`;
    aliases.set(key, family);
    for (const [tuple, face] of group.faces)
      fonts.push({
        id: `web-font:${identity}:${tuple}`,
        family,
        weight: face.source.weight,
        italic: face.source.italic,
        bytes: face.body.bytes,
        bodyDigest: `sha256:${face.body.hash}`,
      });
  }
  const matchSource = createCatalogFontResolver(
    [...groups.values()].map((group) => group.family),
    '',
  );
  return {
    fonts,
    resolveFontFamily: (cssFamily) => {
      const source = matchSource(cssFamily);
      return source ? aliases.get(source.toLowerCase())! : fallback(cssFamily);
    },
  };
}
