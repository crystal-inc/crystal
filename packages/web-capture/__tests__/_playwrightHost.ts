import type { Page } from 'playwright';
import { createFontNormalizer, type CaptureHost } from '../src';
import { createNodeFontWasmLoaders } from '../src/fonts/node-font-loaders';
import type { CaptureResources } from './_captureResources';
import { evaluateClosure } from './_chromium';

let normalize: ReturnType<typeof createFontNormalizer> | null = null;

/**
 * The Playwright `CaptureHost` the package's tests drive: serialized closures (the server's
 * `__name` shim), the CDP response reader when the page was opened with one, and the Node font
 * normalizer, declaring Chromium's font-weight behavior. Visual regions are not captured; image
 * sizes are a fixed 10×10.
 */
export function playwrightTestHost(
  page: Page,
  resources?: CaptureResources,
  overrides: Partial<CaptureHost> = {},
): CaptureHost {
  let n = 0;
  return {
    newStateKey: () => `__t${n++}`,
    evaluate: (fn, arg) => evaluateClosure(page, fn, arg),
    captureVisualRegion: async () => null,
    readLoadedAsset: async (url, kind) =>
      (await resources?.readDataUrl(url, kind)) ?? null,
    readStyleSheets: async () => (await resources?.readStyleSheets()) ?? [],
    normalizeFont: (bytes, request) =>
      (normalize ??= createFontNormalizer(createNodeFontWasmLoaders()))(
        bytes,
        request,
      ),
    imageSize: async () => ({ width: 10, height: 10 }),
    // Chromium, like the server host it stands in for.
    fontFaceAutoWeight: 'font-range',
    ...overrides,
  };
}
