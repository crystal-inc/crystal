// Bundled by font-normalizer.browser.test.ts into a page: the browser loaders, nothing from Node.
import {
  createBrowserFontWasmLoaders,
  type BrowserFontWasmLoaderOptions,
} from '../../src/fonts/browser-font-loaders';
import {
  createFontNormalizer,
  type NormalizeFontRequest,
} from '../../src/fonts/font-normalizer';

const WASM_URLS = { harfbuzzSubsetWasm: '/harfbuzz-subset.wasm' };
const normalize = createFontNormalizer(createBrowserFontWasmLoaders(WASM_URLS));

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

const loadersByUrl = new Map<
  string,
  ReturnType<typeof createBrowserFontWasmLoaders>
>();

Object.assign(globalThis, {
  /** Calls one long-lived loader per wasm URL directly, so retry behaviour is observable. */
  async __instanceAxes(
    base64: string,
    pins: Record<string, number>,
    maxBytes: number,
    harfbuzzSubsetWasm: string,
  ) {
    let loaders = loadersByUrl.get(harfbuzzSubsetWasm);
    if (!loaders) {
      loaders = createBrowserFontWasmLoaders({ harfbuzzSubsetWasm });
      loadersByUrl.set(harfbuzzSubsetWasm, loaders);
    }
    try {
      const out = await loaders.instanceAxes(
        fromBase64(base64),
        pins,
        maxBytes,
      );
      return { bytes: out && toBase64(out) };
    } catch (error) {
      return { error: error instanceof Error ? error.name : String(error) };
    }
  },

  /** Fresh loaders when options are given, so a deadline test does not share a warm wasm. */
  async __normalizeFont(
    base64: string,
    request: NormalizeFontRequest,
    options?: BrowserFontWasmLoaderOptions,
  ) {
    const run = options
      ? createFontNormalizer(createBrowserFontWasmLoaders(WASM_URLS, options))
      : normalize;
    try {
      const out = await run(fromBase64(base64), request);
      return { font: out && { ...out, bytes: toBase64(out.bytes) } };
    } catch (error) {
      return { error: error instanceof Error ? error.name : String(error) };
    }
  },
});
