// The background task worker: runs the registered tasks off the editor's
// thread (see `runBackgroundTask`). Nothing here may touch `document`,
// `window` or `localStorage`.
import { setIdGenerator } from '@repo/shared';
import { BACKGROUND_TASKS } from './backgroundTaskRegistry';
import type { BackgroundReply, BackgroundRequest } from './backgroundProtocol';
import { createBackgroundWorkerRuntime } from './backgroundWorkerRuntime';
import { randomId } from './randomId';

interface WorkerScope {
  onmessage: ((event: MessageEvent<BackgroundRequest>) => void) | null;
  postMessage(message: BackgroundReply, transfer: Transferable[]): void;
}

// Ids a task mints land in the editor's documents: they must never repeat the
// editor's, so the worker cannot keep the default counter.
setIdGenerator(randomId);

const scope = globalThis as unknown as WorkerScope;
const runtime = createBackgroundWorkerRuntime(BACKGROUND_TASKS, (reply, transfer) =>
  scope.postMessage(reply, transfer),
);
scope.onmessage = ({ data }) => {
  void runtime.receive(data);
};
scope.postMessage({ type: 'ready' }, []);
