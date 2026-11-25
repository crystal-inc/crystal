import type { BackgroundTask } from '@/shared/background/backgroundTask';
import type {
  BackgroundReply,
  BackgroundRequest,
  BackgroundWorkerLike,
} from '@/shared/background/backgroundProtocol';
import { createBackgroundWorkerRuntime } from '@/shared/background/backgroundWorkerRuntime';

export interface FakeBackgroundWorker extends BackgroundWorkerLike {
  terminated: boolean;
  /** Requests the worker got, as cloned on arrival. */
  readonly received: BackgroundRequest[];
  /** Fail as a worker whose script threw. */
  crash(): void;
}

/**
 * A worker that behaves like a real one across the thread boundary: every
 * message is structured-cloned (buffers in `transfer` are moved), every
 * delivery is a separate task, and — as WebKit does for a module worker —
 * whatever is posted before its `ready` is dropped.
 */
export function startFakeBackgroundWorker(
  tasks: readonly BackgroundTask<never, unknown, unknown>[],
): FakeBackgroundWorker {
  let started = false;
  const deliver = (reply: BackgroundReply, transfer: Transferable[]) => {
    const cloned = structuredClone(reply, { transfer });
    setTimeout(() => {
      if (!worker.terminated) worker.onmessage?.({ data: cloned } as never);
    });
  };
  const runtime = createBackgroundWorkerRuntime(tasks, deliver);
  const worker: FakeBackgroundWorker = {
    terminated: false,
    received: [],
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      const cloned = structuredClone(message, { transfer });
      if (!started) return;
      setTimeout(() => {
        if (worker.terminated) return;
        worker.received.push(cloned);
        void runtime.receive(cloned);
      });
    },
    terminate() {
      worker.terminated = true;
    },
    crash() {
      worker.onerror?.({ message: 'boom' } as ErrorEvent);
    },
  };
  setTimeout(() => {
    started = true;
    deliver({ type: 'ready' }, []);
  });
  return worker;
}
