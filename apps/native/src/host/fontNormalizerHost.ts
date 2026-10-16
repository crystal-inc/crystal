// The app's capture font normalizer: the client, its worker and the wasm, wired together.
//
// The worker must never cross origins. In `native:dev` the document is `tauri://localhost`
// while modules come from Vite over `http://localhost`, and WebKit refuses a module worker
// script from another origin (see `hashFrozenBlob.ts`). So the worker is a Blob, which takes
// the document's origin wherever the code came from:
// - a build inlines the whole worker bundle (`?worker&inline`);
// - Vite's dev server does not inline (it would still point the worker at its own origin), so
//   dev starts a Blob module worker that imports the worker module — a cross-origin module
//   IMPORT under Vite's CORS policy, the same way the document loads its own modules.
//
// harfbuzz-subset's wasm is fetched here, on the main thread (the app's own asset in a build;
// Vite's, under CORS, in dev), and handed to each worker as bytes.
import harfbuzzSubsetWasm from '@harfbuzzjs-dist/harfbuzz-subset.wasm?url';
import { MAX_CONCURRENT_FONT_JOBS } from '@repo/web-capture';
import InlineFontNormalizerWorker from './fontNormalizer.worker.ts?worker&inline';
import { createWorkerFontNormalizer } from './fontNormalizerClient';

/** Not a literal on purpose: Vite must not treat the dev-only URL below as a build asset. */
const DEV_WORKER_MODULE = './fontNormalizer.worker.ts';

function createFontNormalizerWorker(): Worker {
  if (!import.meta.env.DEV) return new InlineFontNormalizerWorker();
  const module = new URL(DEV_WORKER_MODULE, import.meta.url).href;
  // The Blob releases itself once its module has run, as Vite's own inline workers do.
  const source = URL.createObjectURL(
    new Blob(
      [`import ${JSON.stringify(module)}; URL.revokeObjectURL(import.meta.url);`],
      { type: 'text/javascript' },
    ),
  );
  return new Worker(source, { type: 'module' });
}

async function loadHarfbuzzSubsetWasm(): Promise<ArrayBuffer> {
  const response = await fetch(new URL(harfbuzzSubsetWasm, import.meta.url));
  if (!response.ok)
    throw new Error(`harfbuzz-subset.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

/**
 * `CaptureHost.normalizeFont` for the app: Blob workers fed the wasm by the main thread, as many
 * as one capture normalizes at once, leaving a core to the editor.
 */
export function createAppFontNormalizer() {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 2;
  return createWorkerFontNormalizer(
    createFontNormalizerWorker,
    loadHarfbuzzSubsetWasm,
    { workers: Math.max(1, Math.min(MAX_CONCURRENT_FONT_JOBS, cores - 1)) },
  );
}
