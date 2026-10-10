import type { WebImportFontAsset } from '@repo/api-contracts';
import type { SourceImportFont } from '@repo/engine/import';
import { computeImageHash, decodeDataUrl } from '@repo/shared';
import {
  createCatalogFontResolver,
  firstFontFamily,
  type FontFamilyResolver,
} from './fontFamily';

/** Bind text to exact source bytes under a stable identity, isolated from same-name catalogue fonts. */
export function convertWebFonts(
  captured: readonly WebImportFontAsset[],
  fallback: FontFamilyResolver = firstFontFamily,
): { fonts: SourceImportFont[]; resolveFontFamily: FontFamilyResolver } {
  if (captured.length > 256)
    throw new Error('Web import exceeds the font resource count budget');
  const groups = new Map<
    string,
    {
      family: string;
      faces: Map<
        string,
        { source: WebImportFontAsset; bytes: Uint8Array; hash: string }
      >;
    }
  >();
  let totalBytes = 0;
  for (const source of captured) {
    if (source.dataUrl.length > 6_670_000)
      throw new Error('Web font exceeds the encoded resource budget');
    const decoded = decodeDataUrl(source.dataUrl);
    if (!decoded.ok)
      throw new Error(
        `Invalid web font for ${source.family}: ${decoded.reason}`,
      );
    const bytes = decoded.bytes;
    if (!bytes?.byteLength || bytes.byteLength > 5_000_000)
      throw new Error(
        `Web font bytes are invalid or too large for ${source.family}`,
      );
    totalBytes += bytes.byteLength;
    if (totalBytes > 50_000_000)
      throw new Error('Web fonts exceed the combined resource budget');
    const family = firstFontFamily(source.family);
    const key = family.toLowerCase();
    const group = groups.get(key) ?? { family, faces: new Map() };
    groups.set(key, group);
    const tuple = `${source.weight}:${source.italic ? 1 : 0}`;
    const hash = computeImageHash(bytes);
    const existing = group.faces.get(tuple);
    if (existing && existing.hash !== hash)
      throw new Error(
        `Conflicting exact web font bytes for ${family} ${tuple}`,
      );
    group.faces.set(tuple, { source, bytes, hash });
  }
  const aliases = new Map<string, string>();
  const fonts: SourceImportFont[] = [];
  for (const [key, group] of groups) {
    const identity = computeImageHash(
      new TextEncoder().encode(
        JSON.stringify({
          family: key,
          faces: [...group.faces]
            .map(([tuple, face]) => ({ tuple, hash: face.hash }))
            .sort((a, b) => a.tuple.localeCompare(b.tuple)),
        }),
      ),
    );
    const family = `${group.family.slice(0, 220)} [web ${identity.slice(0, 8)}]`;
    aliases.set(key, family);
    for (const [tuple, face] of group.faces)
      fonts.push({
        id: `web-font:${identity}:${tuple}`,
        family,
        weight: face.source.weight,
        italic: face.source.italic,
        bytes: face.bytes,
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
