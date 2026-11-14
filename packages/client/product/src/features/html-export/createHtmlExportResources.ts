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
import { programFillKey } from './programFillKey';

/** Export-call-owned buffers; exact document fonts take precedence over the catalog. */
export function createHtmlExportResources(
  doc: WorkspaceDoc | null,
  options: {
    maxResourceBytes?: number;
    /** Bytes read ahead of a synchronous serialization (some live outside the document). */
    images?: ReadonlyMap<string, Uint8Array>;
    imageSizes?: ReadonlyMap<
      string,
      { readonly width: number; readonly height: number }
    >;
    onImageSizeRequested?: (source: string) => void;
    /** Program fills drawn ahead of serialization (`rasterizeProgramFills`). */
    programFills?: ReadonlyMap<string, string>;
  } = {},
): HtmlExportResources {
  const max = options.maxResourceBytes ?? 24 * 1024 * 1024;
  let usedBytes = 0;
  const charge = (size: number): void => {
    usedBytes += size;
    if (usedBytes > max) throw new HtmlExportLimitError('bytes');
  };
  const imageUrls = new Map<string, string | null>();
  const chargedStills = new Set<string>();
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
        } else imageUrls.set(source, null);
      }
      return imageUrls.get(source) ?? null;
    },
    programFill(nodeId, fillIndex) {
      const key = programFillKey(nodeId, fillIndex);
      const still = options.programFills?.get(key) ?? null;
      // Charged once, like an image read more than once.
      if (still && !chargedStills.has(key)) {
        chargedStills.add(key);
        charge(still.length);
      }
      return still;
    },
    imageSize(source) {
      options.onImageSizeRequested?.(source);
      return options.imageSizes?.get(source) ?? null;
    },
    font(tuple) {
      const key = fontTupleKey(tuple.family, tuple.weight, tuple.italic);
      if (!fontSources.has(key)) {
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
      }
      return fontSources.get(key) ?? [];
    },
  };
}
