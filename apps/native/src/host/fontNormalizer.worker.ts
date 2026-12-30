// The capture's font normalizer, off the main thread (see `fontNormalizerClient.ts`).
//
// This worker fetches nothing and imports nothing at run time: it is built as a Blob worker
// (`fontNormalizerHost.ts`), which has no base URL to load a split chunk or a relative asset
// from, so wawoff2 is bundled into it and harfbuzz-subset's wasm arrives as bytes in `init`.
import { CaptureLimitError, createFontNormalizer } from '@repo/web-capture';
import { createBrowserFontWasmLoaders } from '@repo/web-capture/fonts/browser';
import type {
  FontWorkerReply,
  FontWorkerRequest,
} from './fontNormalizerClient';

let normalize: ReturnType<typeof createFontNormalizer> | null = null;

self.onmessage = async ({ data }: MessageEvent<FontWorkerRequest>) => {
  if (data.type === 'init') {
    normalize = createFontNormalizer(
      createBrowserFontWasmLoaders({ harfbuzzSubsetWasm: data.wasm }),
    );
    return;
  }
  let reply: FontWorkerReply;
  let transfer: Transferable[] = [];
  try {
    if (!normalize) throw new Error('the font worker has no wasm yet');
    let lost: string | undefined;
    const font = await normalize(data.bytes, data.request, {
      onLost: (reason) => (lost = reason),
    });
    // A result may view a larger buffer (wasm output); send exactly its bytes.
    const bytes = font?.bytes.slice();
    reply = {
      id: data.id,
      ok: true,
      font: font && bytes ? { ...font, bytes } : null,
      lost,
    };
    if (bytes) transfer = [bytes.buffer];
  } catch (error) {
    reply = {
      id: data.id,
      ok: false,
      limit: error instanceof CaptureLimitError,
      lost: String(error),
    };
  }
  self.postMessage(reply, { transfer });
};
