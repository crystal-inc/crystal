import { createSameOriginModuleWorker } from '@/platform/createSameOriginModuleWorker';
// The background task worker in the app. It must never cross origins (in
// `native:dev` the document is `tauri://localhost` while modules come from
// Vite over `http://localhost`, and WebKit refuses a module worker script from
// another origin), so it is a Blob, as the page preview worker is: a build
// inlines the worker bundle, the dev server's Blob imports the served module.
import InlineBackgroundWorker from './backgroundTask.worker.ts?worker&inline';
import type { BackgroundWorkerLike } from './backgroundProtocol';

/** Not a literal on purpose: Vite must not treat the dev-only URL as a build asset. */
const DEV_WORKER_MODULE = './backgroundTask.worker.ts';

export function startBackgroundWorker(): BackgroundWorkerLike {
  if (!import.meta.env.DEV)
    return new InlineBackgroundWorker() as unknown as BackgroundWorkerLike;
  return createSameOriginModuleWorker(
    new URL(DEV_WORKER_MODULE, import.meta.url),
    'background-tasks',
  ) as unknown as BackgroundWorkerLike;
}
