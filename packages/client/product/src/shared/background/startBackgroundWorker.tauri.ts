import { createSameOriginModuleWorker } from '@/platform/createSameOriginModuleWorker';
// The background task worker in the app. It must never cross origins (in
// `native:dev` the document is `tauri://localhost` while modules come from
// Vite over `http://localhost`, and WebKit refuses a module worker script from
// another origin), so it uses a Blob. A build inlines the worker bundle.
// In development the Blob imports the served module.
import type { BackgroundWorkerLike } from './backgroundProtocol';

/** Not a literal on purpose: Vite must not treat the dev-only URL as a build asset. */
const DEV_WORKER_MODULE = './backgroundTask.worker.ts';

export function startBackgroundWorker(): BackgroundWorkerLike {
  if (!import.meta.env.DEV) {
    // The existing runner queues posts until the module worker emits 'ready'.
    // Defer only loading the inline factory. Keep the Blob origin and transfer contract.
    return loadBackgroundWorker(async () => {
      const { default: Inline } =
        await import('./backgroundTask.worker.ts?worker&inline');
      return new Inline() as unknown as BackgroundWorkerLike;
    });
  }
  return createSameOriginModuleWorker(
    new URL(DEV_WORKER_MODULE, import.meta.url),
    'background-tasks',
  ) as unknown as BackgroundWorkerLike;
}

export function loadBackgroundWorker(
  load: () => Promise<BackgroundWorkerLike>,
): BackgroundWorkerLike {
  let worker: BackgroundWorkerLike | undefined;
  let closed = false;
  const bridge: BackgroundWorkerLike = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      if (!worker) throw new Error('Background worker not ready');
      worker.postMessage(message, transfer);
    },
    terminate() {
      closed = true;
      worker?.terminate();
      worker = undefined;
    },
  };
  void load().then(
    (next) => {
      if (closed) {
        next.terminate();
        return;
      }
      worker = next;
      next.onmessage = (e) => bridge.onmessage?.(e);
      next.onerror = (e) => bridge.onerror?.(e);
      next.onmessageerror = (e) => bridge.onmessageerror?.(e);
    },
    () => {
      if (!closed) bridge.onerror?.(new Event('error'));
    },
  );
  return bridge;
}
