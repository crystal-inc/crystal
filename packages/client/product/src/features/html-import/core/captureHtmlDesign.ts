/**
 * Measures an HTML design in a sandboxed frame (`@repo/web-capture/hosts/iframe`) and answers it
 * as a device capture, which the background conversion checks against the layer-tree contract.
 * Loaded on the first import only.
 */
import {
  capturePage,
  CaptureLimitError,
  createFontNormalizer,
} from '@repo/web-capture';
import { createBrowserFontWasmLoaders } from '@repo/web-capture/fonts/browser';
import { openHtmlCaptureFrame } from '@repo/web-capture/hosts/iframe';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';
import type { CapturedPageSource } from '@/features/web-import/background/convertCapturedPage';
import { HtmlImportError } from '../HtmlImportError';
import type { HtmlDesign } from './htmlDesignFormat';
import { loadCatalogFonts } from './loadCatalogFonts';

/**
 * Embedded fonts are decoded here. One that needs an axis other than its weight pinned has no
 * instancer (HarfBuzz) in this path: its text keeps the CSS family, as a capture warning says.
 */
const normalizeFont = createFontNormalizer({
  decompressWoff2: createBrowserFontWasmLoaders({ harfbuzzSubsetWasm: '' })
    .decompressWoff2,
  instanceAxes: async () => null,
});

export async function captureHtmlDesign(
  { html, rootSelector }: HtmlDesign,
  signal: AbortSignal,
): Promise<Extract<CapturedPageSource, { kind: 'device-capture' }>> {
  const { host, dispose } = await openHtmlCaptureFrame(html, {
    viewport: INSERT_PAGE_VIEWPORT,
    normalizeFont,
    signal,
  });
  try {
    await loadCatalogFonts(host);
    signal.throwIfAborted();
    const { layerTree, warnings } = await capturePage(host, {
      viewport: {
        ...INSERT_PAGE_VIEWPORT,
        pixelRatio: 1,
        fullHeight: rootSelector === undefined,
      },
      ...(rootSelector === undefined
        ? {}
        : { root: { selector: rootSelector } }),
      // Nothing of the document runs, so its controls lead nowhere.
      probeControls: false,
      signal,
    });
    const { root } = layerTree;
    // One element copied on its own may be a plain box: its paint is the design.
    const painted =
      rootSelector !== undefined &&
      (root.fills.length > 0 || !!root.strokes?.length);
    if (root.kind !== 'frame' || !(root.children.length || painted))
      throw new HtmlImportError('empty', 'the page paints nothing');
    return { kind: 'device-capture', layerTree, warnings };
  } catch (error) {
    if (error instanceof CaptureLimitError)
      throw new HtmlImportError('limit-exceeded', error.message, {
        cause: error,
      });
    throw error;
  } finally {
    dispose();
  }
}
