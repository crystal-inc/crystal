import {
  CaptureLimitError,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type NormalizedFont,
  type NormalizeFontRequest,
} from '@repo/web-capture';

/**
 * Main thread → worker. `init` hands over harfbuzz-subset's wasm once per worker (the worker
 * never fetches); each `normalize` is one font. Both buffers are transferred.
 */
export type FontWorkerRequest =
  | { readonly type: 'init'; readonly wasm: ArrayBuffer }
  | {
      readonly type: 'normalize';
      readonly id: number;
      readonly bytes: Uint8Array;
      readonly request: NormalizeFontRequest;
    };

/** Worker → main thread. `limit` marks a `CaptureLimitError`; any other failure is "no font". */
export type FontWorkerReply =
  | { readonly id: number; readonly ok: true; readonly font: NormalizedFont | null }
  | { readonly id: number; readonly ok: false; readonly limit: boolean };

/** The part of `Worker` the client uses, so tests can stand in for it. */
export interface FontWorkerLike {
  onmessage: ((event: MessageEvent<FontWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(
    message: FontWorkerRequest,
    options: { transfer: Transferable[] },
  ): void;
  terminate(): void;
}

export interface WorkerFontNormalizerOptions {
  /** Per-request deadline; past it the worker is terminated and every pending request is null. */
  timeoutMs?: number;
  /** An idle worker is terminated after this long, releasing its wasm memory. */
  idleMs?: number;
  /**
   * Most workers normalizing at once. A capture asks for up to `MAX_CONCURRENT_FONT_JOBS` fonts
   * together; each request goes to the least busy worker, and a worker is created only when
   * every existing one is busy.
   */
  workers?: number;
}

const IDLE_MS = 60_000;

interface Pending {
  resolve(font: NormalizedFont | null): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * `CaptureHost.normalizeFont` on a pool of up to `options.workers` Web Workers (one by default),
 * each the worker described below. A request goes to an idle worker, a new one while the pool
 * has room, or else to the worker with the fewest requests in flight; every worker keeps its own
 * deadline, idle timeout and wasm.
 */
export function createWorkerFontNormalizer(
  createWorker: () => FontWorkerLike,
  loadWasm: () => Promise<ArrayBuffer>,
  options: WorkerFontNormalizerOptions = {},
): CaptureHost['normalizeFont'] {
  const size = Math.max(1, Math.floor(options.workers ?? 1));
  const pool: { normalize: CaptureHost['normalizeFont']; inFlight: number }[] = [];
  return (bytes, request) => {
    let member = pool.find((candidate) => candidate.inFlight === 0);
    if (!member && pool.length < size) {
      member = {
        normalize: createSingleWorkerFontNormalizer(createWorker, loadWasm, options),
        inFlight: 0,
      };
      pool.push(member);
    }
    member ??= pool.reduce((least, candidate) =>
      candidate.inFlight < least.inFlight ? candidate : least,
    );
    const chosen = member;
    chosen.inFlight++;
    return chosen.normalize(bytes, request).finally(() => {
      chosen.inFlight--;
    });
  };
}

/**
 * `CaptureHost.normalizeFont` on a Web Worker. harfbuzz instancing is synchronous wasm that no
 * timer can preempt on the thread running it; off the main thread the editor stays responsive,
 * and a call that outlives its deadline is ended by terminating the worker. The worker is
 * created on the first font and terminated after `idleMs` without one.
 *
 * `loadWasm` fetches harfbuzz-subset's bytes on the main thread — from the document's own
 * origin — once per worker, which receives them before its first font; a failed load answers
 * that worker's fonts `null` and the next font starts over with a fresh worker.
 */
function createSingleWorkerFontNormalizer(
  createWorker: () => FontWorkerLike,
  loadWasm: () => Promise<ArrayBuffer>,
  options: WorkerFontNormalizerOptions,
): CaptureHost['normalizeFont'] {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CAPTURE_LIMITS.maxEvaluateMs;
  const idleMs = options.idleMs ?? IDLE_MS;
  let worker: FontWorkerLike | null = null;
  /** Settles `true` once the current worker has its wasm, `false` when it never will. */
  let ready: Promise<boolean> = Promise.resolve(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 0;
  const pending = new Map<number, Pending>();

  /** Ends the current worker; whatever it still owed resolves null. */
  const retire = () => {
    worker?.terminate();
    worker = null;
    clearTimeout(idleTimer);
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    pending.clear();
  };

  const settleIdle = () => {
    clearTimeout(idleTimer);
    if (pending.size === 0) idleTimer = setTimeout(retire, idleMs);
  };

  const ensureWorker = (): FontWorkerLike => {
    if (worker) return worker;
    const created = createWorker();
    created.onmessage = ({ data }) => {
      // A reply from a retired worker finds nothing pending under its id.
      if (created !== worker) return;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      clearTimeout(entry.timer);
      if (data.ok) entry.resolve(data.font);
      else if (data.limit)
        entry.reject(new CaptureLimitError('source font exceeds its byte budget'));
      else entry.resolve(null);
      settleIdle();
    };
    created.onerror = () => {
      if (created === worker) retire();
    };
    worker = created;
    ready = (async () => {
      try {
        const wasm = await loadWasm();
        if (created !== worker) return false;
        created.postMessage({ type: 'init', wasm }, { transfer: [wasm] });
        return true;
      } catch {
        if (created === worker) retire();
        return false;
      }
    })();
    return created;
  };

  return (bytes, request) => {
    clearTimeout(idleTimer);
    let target: FontWorkerLike;
    try {
      target = ensureWorker();
    } catch {
      return Promise.resolve(null);
    }
    const id = nextId++;
    // A copy: transferring detaches the buffer, and capture reuses a source across faces.
    const copy = bytes.slice();
    return new Promise<NormalizedFont | null>((resolve, reject) => {
      const timer = setTimeout(retire, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      void ready.then((loaded) => {
        // Retiring (the deadline, a failed load, a crash) has already answered this request.
        if (!loaded || target !== worker || !pending.has(id)) return;
        try {
          target.postMessage(
            { type: 'normalize', id, bytes: copy, request },
            { transfer: [copy.buffer] },
          );
        } catch {
          pending.delete(id);
          clearTimeout(timer);
          resolve(null);
          settleIdle();
        }
      });
    });
  };
}
