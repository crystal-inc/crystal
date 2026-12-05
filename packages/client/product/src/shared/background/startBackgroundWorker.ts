import type { BackgroundWorkerLike } from './backgroundProtocol';

/**
 * Starts the background task worker. In the browser the document and its
 * modules share one origin, so the worker is the bundled module itself.
 */
export function startBackgroundWorker(): BackgroundWorkerLike {
  return new Worker(new URL('./backgroundTask.worker.ts', import.meta.url), {
    type: 'module',
    name: 'background-tasks',
  }) as unknown as BackgroundWorkerLike;
}
