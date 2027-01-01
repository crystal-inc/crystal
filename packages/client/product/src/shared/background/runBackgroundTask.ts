/**
 * Run a background task (`backgroundTask.ts`) off the editor's thread.
 *
 * Lifetime contract of the shared runner: ONE worker, started on the first
 * run, shared by every run (a task's synchronous work is serialized in it),
 * and terminated
 * - `IDLE_MS` after the last pending run settled, or at once when a task that
 *   reads a whole document ran in it;
 * - at once when the last pending run is cancelled, so abandoned work stops;
 * - when it crashes (fails to start, an uncaught error, a reply that cannot
 *   be read): every pending run rejects with `BackgroundWorkerCrashed`, and
 *   the next run starts a new worker.
 * A cancelled run rejects with its signal's reason and its reply is dropped.
 * A run whose request cannot be posted rejects with that error, alone.
 * Parts a task emits reach `onPart` in order, before the run resolves; a
 * throwing `onPart` rejects (and cancels) the run.
 * Where there is no `Worker` (tests, a server render) the task runs on the
 * calling thread, still answering asynchronously.
 */
import {
  BackgroundTaskError,
  BackgroundWorkerCrashed,
  type BackgroundTask,
} from './backgroundTask';
import type {
  BackgroundReply,
  BackgroundRequest,
  BackgroundWorkerLike,
} from './backgroundProtocol';
import { startBackgroundWorker } from './startBackgroundWorker';

export interface BackgroundRunOptions<Part = never> {
  readonly signal?: AbortSignal;
  /** Buffers inside `input` to move to the worker instead of copying. */
  readonly transfer?: readonly Transferable[];
  /** Each part the task emits, in order, before the run resolves. */
  readonly onPart?: (part: Part) => void;
}

export interface BackgroundTaskRunner {
  run<Input, Output, Part = never>(
    task: BackgroundTask<Input, Output, Part>,
    input: Input,
    options?: BackgroundRunOptions<Part>,
  ): Promise<Output>;
  /**
   * Start the worker ahead of a run that is about to come, so it is loaded by
   * then. Idle teardown still applies when no run follows.
   */
  prepare(): void;
  /** Terminate the worker; pending runs reject. */
  dispose(): void;
}

const IDLE_MS = 30_000;

interface PendingRun {
  readonly readsWholeDocument: boolean;
  resolve(output: unknown): void;
  reject(error: unknown): void;
  part(part: unknown): void;
}

export function createBackgroundTaskRunner(options: {
  readonly start: () => BackgroundWorkerLike;
  readonly idleMs?: number;
}): BackgroundTaskRunner {
  const idleMs = options.idleMs ?? IDLE_MS;
  let worker: BackgroundWorkerLike | null = null;
  let ready = false;
  /** A run that read a whole document ended in this worker. */
  let holdsDocument = false;
  let queued: [BackgroundRequest, Transferable[]][] = [];
  const pending = new Map<number, PendingRun>();
  let nextId = 1;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const clearIdle = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = null;
  };

  const teardown = () => {
    clearIdle();
    const stopping = worker;
    worker = null;
    ready = false;
    holdsDocument = false;
    queued = [];
    if (stopping) {
      stopping.onmessage = null;
      stopping.onerror = null;
      stopping.onmessageerror = null;
      stopping.terminate();
    }
  };

  const crash = (message: string) => {
    const runs = [...pending.values()];
    pending.clear();
    teardown();
    for (const run of runs) run.reject(new BackgroundWorkerCrashed(message));
  };

  const settled = () => {
    if (pending.size > 0 || worker === null) return;
    clearIdle();
    if (holdsDocument) teardown();
    else idleTimer = setTimeout(teardown, idleMs);
  };

  /** A request the worker cannot take (an uncloneable input, a bad transfer
   *  list) fails its own run only; the worker and other runs go on. */
  const post = (request: BackgroundRequest, transfer: Transferable[]) => {
    try {
      worker?.postMessage(request, transfer);
    } catch (error) {
      const run = request.type === 'run' ? pending.get(request.id) : undefined;
      if (!run) return;
      pending.delete(request.id);
      run.reject(error);
      settled();
    }
  };

  const send = (request: BackgroundRequest, transfer: Transferable[]) => {
    if (!worker) return;
    if (ready) post(request, transfer);
    else queued.push([request, transfer]);
  };

  /** A run given up on: the last one stops the worker, so its work stops. */
  const cancelRun = (id: number) => {
    if (pending.size === 0) teardown();
    else send({ type: 'cancel', id }, []);
  };

  const receive = (reply: BackgroundReply) => {
    if (reply.type === 'ready') {
      ready = true;
      const waiting = queued;
      queued = [];
      for (const [request, transfer] of waiting) post(request, transfer);
      return;
    }
    const run = pending.get(reply.id);
    // A cancelled run's late answer.
    if (!run) return;
    if (reply.type === 'part') {
      try {
        run.part(reply.part);
      } catch (error) {
        pending.delete(reply.id);
        run.reject(error);
        cancelRun(reply.id);
      }
      return;
    }
    pending.delete(reply.id);
    holdsDocument ||= run.readsWholeDocument;
    if (reply.type === 'done') run.resolve(reply.output);
    else run.reject(new BackgroundTaskError(reply.message, reply.name));
    settled();
  };

  const ensureWorker = () => {
    if (worker) return;
    const started = options.start();
    worker = started;
    started.onmessage = (event) => receive(event.data);
    started.onerror = (event) =>
      crash(
        `The background worker stopped: ${
          'message' in event && event.message ? event.message : 'error'
        }`,
      );
    started.onmessageerror = () =>
      crash('The background worker sent a reply that could not be read');
  };

  return {
    run<Input, Output, Part = never>(
      task: BackgroundTask<Input, Output, Part>,
      input: Input,
      runOptions: BackgroundRunOptions<Part> = {},
    ): Promise<Output> {
      const { signal } = runOptions;
      if (signal?.aborted) return Promise.reject(signal.reason);
      clearIdle();
      const id = nextId++;
      return new Promise<Output>((resolve, reject) => {
        const onAbort = () => {
          if (!pending.delete(id)) return;
          reject(signal!.reason);
          cancelRun(id);
        };
        const detach = () => signal?.removeEventListener('abort', onAbort);
        pending.set(id, {
          readsWholeDocument: task.readsWholeDocument === true,
          resolve: (output) => {
            detach();
            resolve(output as Output);
          },
          reject: (error) => {
            detach();
            reject(error);
          },
          part: (part) => runOptions.onPart?.(part as Part),
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          ensureWorker();
        } catch (error) {
          crash(
            `The background worker could not start: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return;
        }
        send({ type: 'run', id, task: task.name, input }, [
          ...(runOptions.transfer ?? []),
        ]);
      });
    },
    prepare() {
      try {
        ensureWorker();
      } catch (error) {
        crash(
          `The background worker could not start: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        return;
      }
      settled();
    },
    dispose: () => crash('The background worker was disposed'),
  };
}

async function runOnThisThread<Input, Output, Part>(
  task: BackgroundTask<Input, Output, Part>,
  input: Input,
  options: BackgroundRunOptions<Part>,
): Promise<Output> {
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const result = await task.run(input, {
    signal,
    emit: (part) => options.onPart?.(part),
  });
  signal.throwIfAborted();
  return result.output;
}

let shared: BackgroundTaskRunner | null = null;

/**
 * Whether a run goes to the shared worker: only from the editor's own thread,
 * where `Worker` exists. A caller already on a worker (a detached render) has
 * no editor's thread to keep free, so its runs stay where they are.
 */
function offloads(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope ===
      'undefined'
  );
}

/** Run `task` in the shared background worker (see the lifetime contract above). */
export function runBackgroundTask<Input, Output, Part = never>(
  task: BackgroundTask<Input, Output, Part>,
  input: Input,
  options: BackgroundRunOptions<Part> = {},
): Promise<Output> {
  if (!offloads()) return runOnThisThread(task, input, options);
  shared ??= createBackgroundTaskRunner({ start: startBackgroundWorker });
  return shared.run(task, input, options);
}

/**
 * Start the shared worker now, for a run expected soon (an import whose
 * capture or file read takes a while), so loading it does not delay the run.
 */
export function prepareBackgroundTasks(): void {
  if (!offloads()) return;
  shared ??= createBackgroundTaskRunner({ start: startBackgroundWorker });
  shared.prepare();
}
