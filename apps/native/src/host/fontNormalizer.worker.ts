// The capture's font normalizer, off the main thread (see `fontNormalizerClient.ts`).
//
// The wasm URL is a Vite asset: `vite.config.ts` aliases `@harfbuzzjs-dist` to the harfbuzzjs
// build `@repo/web-capture` resolves, so both hosts instance fonts with the same binary. The
// app serves it from its own scheme (`tauri://` in a release build); the browser loaders fall
// back to compiling the fetched bytes when that response is not served as application/wasm.
import harfbuzzSubsetWasm from '@harfbuzzjs-dist/harfbuzz-subset.wasm?url';
import { CaptureLimitError, createFontNormalizer } from '@repo/web-capture';
import { createBrowserFontWasmLoaders } from '@repo/web-capture/fonts/browser';
import type { FontWorkerReply, FontWorkerRequest } from './fontNormalizerClient';

const normalize = createFontNormalizer(
  createBrowserFontWasmLoaders({ harfbuzzSubsetWasm }),
);

self.onmessage = async ({ data }: MessageEvent<FontWorkerRequest>) => {
  let reply: FontWorkerReply;
  let transfer: Transferable[] = [];
  try {
    const font = await normalize(data.bytes, data.request);
    // A result may view a larger buffer (wasm output); send exactly its bytes.
    const bytes = font?.bytes.slice();
    reply = { id: data.id, ok: true, font: font && bytes ? { ...font, bytes } : null };
    if (bytes) transfer = [bytes.buffer];
  } catch (error) {
    reply = { id: data.id, ok: false, limit: error instanceof CaptureLimitError };
  }
  self.postMessage(reply, { transfer });
};
