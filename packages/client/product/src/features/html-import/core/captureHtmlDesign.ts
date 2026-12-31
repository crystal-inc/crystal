/**
 * Measures an HTML design in a sandboxed frame (`@repo/web-capture/hosts/iframe`) and answers it
 * as a device capture, which the background conversion checks against the layer-tree contract.
 * Loaded on the first import only.
 */
import {
  capturePage,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureLimits,
  CaptureLimitError,
  createFontNormalizer,
} from '@repo/web-capture';
import { createBrowserFontWasmLoaders } from '@repo/web-capture/fonts/browser';
import { openHtmlCaptureFrame } from '@repo/web-capture/hosts/iframe';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';
import type { CapturedPageSource } from '@/features/web-import/background/convertCapturedPage';
import { HtmlImportError } from '../HtmlImportError';
import type { HtmlDesign } from './htmlDesignFormat';
import { loadCatalogFonts } from './loadCatalogFonts';

/**
 * A design is measured on the user's own machine, so these only stop work without end: far more
 * than the largest design holds. 100 000 layers take about ten seconds and 60 MB. A font keeps
 * the size the layer-tree contract takes.
 */
const DESIGN_LIMITS: CaptureLimits = {
  ...DEFAULT_CAPTURE_LIMITS,
  maxCaptureMs: 15 * 60_000,
  maxEvaluateMs: 2 * 60_000,
  maxSourceFontCaptureMs: 60_000,
  maxPageHeight: 10_000_000,
  maxLayerNodes: 1_000_000,
  // As deep as a browser nests what it parses.
  maxLayerDepth: 512,
  // The longest text a browser holds is little over this.
  maxSnapshotBytes: 500_000_000,
  maxImageBytes: 100_000_000,
  maxRetainedResourceBytes: 1_000_000_000,
  maxImageAssetCharacters: 1_500_000_000,
  maxTotalAssetCharacters: 2_000_000_000,
};

/**
 * Embedded fonts are decoded here. One that needs an axis other than its weight pinned has no
 * instancer (HarfBuzz) in this path: its text keeps the CSS family, as a capture warning says.
 */
const normalizeFont = createFontNormalizer({
  decompressWoff2: createBrowserFontWasmLoaders({ harfbuzzSubsetWasm: '' })
    .decompressWoff2,
  instanceAxes: () => Promise.reject(new Error('no instancer here')),
});

export async function captureHtmlDesign(
  { html, rootSelector }: HtmlDesign,
  signal: AbortSignal,
): Promise<Extract<CapturedPageSource, { kind: 'device-capture' }>> {
  const { host, dispose } = await openHtmlCaptureFrame(html, {
    viewport: INSERT_PAGE_VIEWPORT,
    normalizeFont,
    limits: DESIGN_LIMITS,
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
      limits: DESIGN_LIMITS,
      signal,
    });
    const { root } = layerTree;
    // One element copied on its own may be a plain box: its paint is the design.
    const painted =
      rootSelector !== undefined &&
      (root.fills.length > 0 || !!root.strokes?.length);
    if (root.kind === 'frame' && !(root.children.length || painted))
      throw new HtmlImportError('empty', 'the page paints nothing');
    return {
      kind: 'device-capture',
      layerTree: { ...layerTree, root: framed(root) },
      warnings,
    };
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

/** A picture, an icon or a text copied on its own, in the frame a design is. */
function framed(root: WebImportLayerNode): WebImportLayerNode {
  if (root.kind === 'frame') return root;
  return {
    kind: 'frame',
    name: root.name,
    rect: root.rect,
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    children: [{ ...root, rect: { ...root.rect, x: 0, y: 0 } }],
  };
}
