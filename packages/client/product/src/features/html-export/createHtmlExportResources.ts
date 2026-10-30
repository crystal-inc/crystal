import type { WorkspaceDoc } from '@repo/workspace';
import { getAllRegistered } from '@repo/renderer';
import { encodeImageDataUrl, decodeDataUrl } from '@repo/shared';
import {
  HtmlExportLimitError,
  type HtmlExportResources,
  type HtmlFontSource,
} from '@repo/engine/html-export';
import { createRegisteredFontSources } from './createRegisteredFontSources';
import { findDocumentFont } from '@repo/workspace/resources';
import { fontTupleKey } from '@repo/engine/nodes';

/**
 * Encoded resources a caller keeps ACROSS serializations (the Focus twin
 * re-serializes on every edit). Only successful resolutions are stored, with
 * the bytes they cost, so a hit is still charged against the call's ceiling.
 */
export interface HtmlExportAssetCache {
  readonly imageSizes?: Map<string, { readonly width: number; readonly height: number }>;
  readonly images: Map<
    string,
    { readonly dataUrl: string; readonly byteLength: number }
  >;
  readonly fonts: Map<
    string,
    { readonly sources: readonly HtmlFontSource[]; readonly byteLength: number }
  >;
}

/**
 * Export-call-owned buffers; exact document fonts take precedence over the
 * catalog. `cache`, when given, is a second level the caller owns: read before
 * resolving, written only with non-empty results.
 */
export function createHtmlExportResources(
  doc: WorkspaceDoc | null,
  options: {
    maxResourceBytes?: number;
    /** Bytes read ahead of a synchronous serialization (some live outside the document). */
    images?: ReadonlyMap<string, Uint8Array>;
    imageSizes?: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
    onImageSizeRequested?: (source: string) => void;
    cache?: HtmlExportAssetCache;
  } = {},
): HtmlExportResources {
  const cache = options.cache;
  const max = options.maxResourceBytes ?? 24 * 1024 * 1024;
  let usedBytes = 0;
  const charge = (size: number): void => {
    usedBytes += size;
    if (usedBytes > max) throw new HtmlExportLimitError('bytes');
  };
  const imageUrls = new Map<string, string | null>();
  const fontSources = new Map<string, readonly HtmlFontSource[]>();
  let documentFonts: ReturnType<WorkspaceDoc['getFonts']> | undefined;
  const fontDataUrl = (bytes: Uint8Array): string => {
    charge(bytes.byteLength);
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192)
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    const signature = String.fromCharCode(...bytes.subarray(0, 4));
    const type =
      signature === 'OTTO'
        ? 'otf'
        : signature === 'wOFF'
          ? 'woff'
          : signature === 'wOF2'
            ? 'woff2'
            : 'ttf';
    return `data:font/${type};base64,${btoa(chunks.join(''))}`;
  };
  return {
    image(source) {
      if (!imageUrls.has(source)) {
        const cached = cache?.images.get(source);
        if (cached) {
          charge(cached.byteLength);
          imageUrls.set(source, cached.dataUrl);
          return cached.dataUrl;
        }
        const inline = source.startsWith('data:')
          ? decodeDataUrl(source)
          : null;
        const bytes = inline?.ok
          ? inline.bytes
          : (options.images?.get(source) ?? doc?.getImage(source));
        if (bytes) {
          charge(bytes.byteLength);
          const dataUrl = encodeImageDataUrl(bytes);
          imageUrls.set(source, dataUrl);
          cache?.images.set(source, { dataUrl, byteLength: bytes.byteLength });
        } else imageUrls.set(source, null);
      }
      return imageUrls.get(source) ?? null;
    },
    imageSize(source) {
      options.onImageSizeRequested?.(source);
      return options.imageSizes?.get(source) ?? cache?.imageSizes?.get(source) ?? null;
    },
    font(tuple) {
      const key = fontTupleKey(tuple.family, tuple.weight, tuple.italic);
      if (!fontSources.has(key)) {
        const cached = cache?.fonts.get(key);
        if (cached) {
          charge(cached.byteLength);
          fontSources.set(key, cached.sources);
          return cached.sources;
        }
        const before = usedBytes;
        documentFonts ??= doc?.getFonts() ?? [];
        const source = findDocumentFont(
          documentFonts,
          tuple.family,
          tuple.weight,
          tuple.italic,
        );
        if (source) {
          // The same source-font selection used by editor bootstrap, including
          // weights introduced by editing a stored variable-font family.
          fontSources.set(key, [{ dataUrl: fontDataUrl(source.bytes) }]);
        } else {
          const registered = getAllRegistered().filter(
            (font) =>
              font.family === tuple.family &&
              font.weight === tuple.weight &&
              font.italic === tuple.italic,
          );
          fontSources.set(
            key,
            createRegisteredFontSources(registered, fontDataUrl),
          );
        }
        const sources = fontSources.get(key)!;
        if (sources.length > 0)
          cache?.fonts.set(key, { sources, byteLength: usedBytes - before });
      }
      return fontSources.get(key) ?? [];
    },
  };
}
