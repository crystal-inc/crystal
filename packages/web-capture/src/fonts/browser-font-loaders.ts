// Carries the ambient wawoff2 types into every consumer's program, not only this package's.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./wawoff2.d.ts" />
import decompress from 'wawoff2/decompress.js';
import { CaptureLimitError } from '../capture-host';
import { DEFAULT_CAPTURE_LIMITS } from '../capture-limits';
import type { FontWasmLoaders } from './font-normalizer';
import {
  instanceWithHarfbuzz,
  type HarfbuzzSubsetExports,
} from './harfbuzz-instance';

export interface BrowserFontWasmUrls {
  /** wawoff2 embeds its wasm, so it has no URL to supply. */
  wawoff2?: never;
  /**
   * harfbuzzjs's `harfbuzz-subset.wasm`: the URL the host serves it from (with or without a
   * wasm MIME type), or its bytes — what a worker that must not fetch is handed.
   */
  harfbuzzSubsetWasm: string | BufferSource;
}

export interface BrowserFontWasmLoaderOptions {
  /** Deadline for one instancing call, wasm loading included; past it the call resolves `null`. */
  instanceTimeoutMs?: number;
}

const TIMED_OUT = Symbol('timed out');

/**
 * Streams the module when the response is labelled `application/wasm`, and otherwise compiles
 * the fetched bytes: an app's own asset scheme may not label wasm, which `instantiateStreaming`
 * refuses with a TypeError.
 */
async function instantiateWasm(
  source: string | BufferSource,
): Promise<WebAssembly.WebAssemblyInstantiatedSource> {
  if (typeof source !== 'string') return WebAssembly.instantiate(source, {});
  const response = await fetch(source);
  if (!response.ok)
    throw new Error(`wasm fetch failed: HTTP ${response.status}`);
  try {
    return await WebAssembly.instantiateStreaming(response.clone(), {});
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return WebAssembly.instantiate(await response.arrayBuffer(), {});
  }
}

/**
 * The same wasm the Node loaders run, loaded with web APIs only: wawoff2 (which embeds its
 * wasm) is a static import, so a bundle carrying these loaders carries it too — a Blob worker
 * has no base URL to load a split chunk from — and harfbuzz-subset is streamed from a URL or
 * compiled from bytes.
 *
 * Instancing itself runs synchronously on the calling thread, so the deadline cannot preempt
 * it: the wasm load races a timer, and a result that arrives after the deadline is discarded.
 * Either way a late call resolves `null`, as the Node worker's does.
 */
export function createBrowserFontWasmLoaders(
  urls: BrowserFontWasmUrls,
  options: BrowserFontWasmLoaderOptions = {},
): FontWasmLoaders {
  const timeoutMs = Math.max(
    1,
    options.instanceTimeoutMs ?? DEFAULT_CAPTURE_LIMITS.maxEvaluateMs,
  );
  let harfbuzz: Promise<HarfbuzzSubsetExports> | undefined;
  const loadHarfbuzz = () =>
    (harfbuzz ??= instantiateWasm(urls.harfbuzzSubsetWasm).then(
      ({ instance }) => {
        const exports = instance.exports as unknown as HarfbuzzSubsetExports;
        exports.__wasm_call_ctors?.();
        return exports;
      },
      (error: unknown) => {
        // A failed fetch/compile must not disable instancing for the loader's lifetime.
        harfbuzz = undefined;
        throw error;
      },
    ));
  return {
    decompressWoff2: (bytes) => decompress(bytes),
    async instanceAxes(bytes, pins, maxBytes) {
      const deadline = performance.now() + timeoutMs;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const hb = await Promise.race([
          loadHarfbuzz(),
          new Promise<typeof TIMED_OUT>((resolve) => {
            timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
          }),
        ]);
        if (hb === TIMED_OUT) return null;
        const result = instanceWithHarfbuzz(hb, bytes, pins, maxBytes);
        if (performance.now() > deadline) return null;
        if (!result)
          throw new CaptureLimitError('font instance exceeds the byte budget');
        return result;
      } catch (error) {
        if (error instanceof CaptureLimitError) throw error;
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
