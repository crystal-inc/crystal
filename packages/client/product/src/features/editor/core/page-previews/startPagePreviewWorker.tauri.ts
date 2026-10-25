// The page preview worker in the app. It must never cross origins: in
// `native:dev` the document is `tauri://localhost` while modules come from Vite
// over `http://localhost`, and WebKit refuses a module worker script from
// another origin. So the worker is a Blob, which takes the document's origin
// wherever the code came from (the same arrangement as the capture font
// worker, `apps/native/src/host/fontNormalizerHost.ts`):
// - a build inlines the whole worker bundle (`?worker&inline`);
// - Vite's dev server does not inline, so dev starts a Blob module worker that
//   imports the served module — a cross-origin module IMPORT under Vite's CORS
//   policy, the way the document loads its own modules.
import InlinePagePreviewWorker from './worker/pagePreview.worker.ts?worker&inline';
import type { PagePreviewWorkerLike } from './worker/pagePreviewProtocol';

/** Not a literal on purpose: Vite must not treat the dev-only URL as a build asset. */
const DEV_WORKER_MODULE = './worker/pagePreview.worker.ts';

export function startPagePreviewWorker(): PagePreviewWorkerLike {
  if (!import.meta.env.DEV)
    return new InlinePagePreviewWorker() as unknown as PagePreviewWorkerLike;
  const module = new URL(DEV_WORKER_MODULE, import.meta.url).href;
  // The Blob releases itself once its module has run, as Vite's inline workers do.
  const source = URL.createObjectURL(
    new Blob(
      [
        `import ${JSON.stringify(module)}; URL.revokeObjectURL(import.meta.url);`,
      ],
      { type: 'text/javascript' },
    ),
  );
  return new Worker(source, {
    type: 'module',
    name: 'page-previews',
  }) as unknown as PagePreviewWorkerLike;
}
