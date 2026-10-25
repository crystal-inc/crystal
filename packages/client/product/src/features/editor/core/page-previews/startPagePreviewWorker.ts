import type { PagePreviewWorkerLike } from './worker/pagePreviewProtocol';

/**
 * Starts the page preview worker. In the browser the document and its modules
 * share one origin, so the worker is the bundled module itself.
 */
export function startPagePreviewWorker(): PagePreviewWorkerLike {
  return new Worker(
    new URL('./worker/pagePreview.worker.ts', import.meta.url),
    {
      type: 'module',
      name: 'page-previews',
    },
  ) as unknown as PagePreviewWorkerLike;
}
