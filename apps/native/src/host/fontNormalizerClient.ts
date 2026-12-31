import {
  CaptureLimitError,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type NormalizedFont,
  type NormalizeFontRequest,
  type OnFontLost,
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

/**
 * Worker → main thread. `limit` marks a `CaptureLimitError`; any other failure is "no font",
 * and `lost` says why.
 */
export type FontWorkerReply =
  | {
      readonly id: number;
      readonly ok: true;
      readonly font: NormalizedFont | null;
      readonly lost?: string;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly limit: boolean;
      readonly lost?: string;
    };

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
  /**
   * Per-font deadline, counted from when the font is posted to its worker (not from when it was
   * asked for): past it the worker is terminated, that font answers null, and the fonts queued
   * behind it go on to a fresh worker.
   */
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

type NormalizeFont = CaptureHost['normalizeFont'];

/** One font asked of one worker: queued until it is posted, then running until it answers. */
interface Job {
  readonly bytes: Uint8Array;
  readonly request: NormalizeFontRequest;
  readonly signal: AbortSignal | undefined;
  readonly onLost: OnFontLost | undefined;
  resolve(font: NormalizedFont | null): void;
  reject(error: Error): void;
  /** Set when the job is posted. */
  id?: number;
  timer?: ReturnType<typeof setTimeout>;
  /** Answered already (an abort, a retirement): a later reply is ignored. */
  settled: boolean;
}

/**
 * `CaptureHost.normalizeFont` on a pool of up to `options.workers` Web Workers (one by default),
 * each the worker described below. A request goes to an idle worker, a new one while the pool
 * has room, or else to the worker with the fewest requests in flight (queued and running); every
 * worker keeps its own queue, deadline, idle timeout and wasm.
 */
export function createWorkerFontNormalizer(
  createWorker: () => FontWorkerLike,
  loadWasm: () => Promise<ArrayBuffer>,
  options: WorkerFontNormalizerOptions = {},
): NormalizeFont {
  const size = Math.max(1, Math.floor(options.workers ?? 1));
  const pool: { normalize: NormalizeFont; inFlight: number }[] = [];
  return (bytes, request, call) => {
    let member = pool.find((candidate) => candidate.inFlight === 0);
    if (!member && pool.length < size) {
      member = {
        normalize: createSingleWorkerFontNormalizer(
          createWorker,
          loadWasm,
          options,
        ),
        inFlight: 0,
      };
      pool.push(member);
    }
    member ??= pool.reduce((least, candidate) =>
      candidate.inFlight < least.inFlight ? candidate : least,
    );
    const chosen = member;
    chosen.inFlight++;
    return chosen.normalize(bytes, request, call).finally(() => {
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
 * Fonts are posted ONE AT A TIME, so a font's deadline measures its own normalization rather than
 * the fonts queued ahead of it, and a font whose `signal` ends while it is queued is answered
 * null without ever being posted. One that ends while it runs is answered null at once; the
 * worker's reply for it is ignored when it comes.
 *
 * `loadWasm` fetches harfbuzz-subset's bytes on the main thread, from the document's own
 * origin, once per worker, which receives them before its first font; a failed load answers
 * the font it was for `null` and the next font starts over with a fresh worker.
 *
 * A font answered `null` tells its `onLost` why, unless its own `signal` ended it.
 */
function createSingleWorkerFontNormalizer(
  createWorker: () => FontWorkerLike,
  loadWasm: () => Promise<ArrayBuffer>,
  options: WorkerFontNormalizerOptions,
): NormalizeFont {
  const timeoutMs = options.timeoutMs ?? DEFAULT_CAPTURE_LIMITS.maxEvaluateMs;
  const idleMs = options.idleMs ?? IDLE_MS;
  let worker: FontWorkerLike | null = null;
  /** Settles once the current worker has its wasm, or has been retired without it. */
  let ready: Promise<void> = Promise.resolve();
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let nextId = 0;
  const queue: Job[] = [];
  /** The job posted to the worker and not yet answered by it. */
  let running: Job | null = null;

  const answer = (job: Job, font: NormalizedFont) => {
    if (job.settled) return;
    job.settled = true;
    clearTimeout(job.timer);
    job.resolve(font);
  };

  const lose = (job: Job, reason: string) => {
    if (job.settled) return;
    job.settled = true;
    clearTimeout(job.timer);
    job.onLost?.(reason);
    job.resolve(null);
  };

  /** Ends the current worker. Whatever it was running is lost to `reason`; the queue stays. */
  const retire = (reason: string) => {
    worker?.terminate();
    worker = null;
    clearTimeout(idleTimer);
    const held = running;
    running = null;
    if (held) lose(held, reason);
  };

  const settleIdle = () => {
    clearTimeout(idleTimer);
    if (!running && queue.length === 0)
      idleTimer = setTimeout(() => retire('the font worker was idle'), idleMs);
  };

  const ensureWorker = (): FontWorkerLike => {
    if (worker) return worker;
    const created = createWorker();
    created.onmessage = ({ data }) => {
      // A reply from a retired worker, or for a font already answered, changes nothing.
      if (created !== worker || running?.id !== data.id) return;
      const job = running;
      running = null;
      clearTimeout(job.timer);
      if (data.ok && data.font) answer(job, data.font);
      else if (!data.ok && data.limit && !job.settled) {
        job.settled = true;
        clearTimeout(job.timer);
        job.reject(
          new CaptureLimitError('source font exceeds its byte budget'),
        );
      } else lose(job, data.lost ?? 'the font worker gave no reason');
      pump();
    };
    created.onerror = (event) => {
      if (created !== worker) return;
      retire(`the font worker failed: ${event.message || 'no message'}`);
      pump();
    };
    worker = created;
    ready = (async () => {
      try {
        const wasm = await loadWasm();
        if (created !== worker) return;
        created.postMessage({ type: 'init', wasm }, { transfer: [wasm] });
      } catch (error) {
        if (created !== worker) return;
        retire(`the font wasm did not load: ${String(error)}`);
        pump();
      }
    })();
    return created;
  };

  /** Posts the next queued font once the worker is free and ready. */
  const pump = () => {
    if (running) return;
    let job: Job | undefined;
    while ((job = queue.shift()) && job.settled);
    if (!job) return settleIdle();
    clearTimeout(idleTimer);
    let target: FontWorkerLike;
    try {
      target = ensureWorker();
    } catch (error) {
      lose(job, `the font worker did not start: ${String(error)}`);
      return pump();
    }
    running = job;
    const posted = job;
    void ready.then(() => {
      // Its worker was retired meanwhile, and the font lost with it.
      if (running !== posted) return;
      // Answered meanwhile (its signal ended): the worker is free for the next font.
      if (posted.settled) {
        running = null;
        return pump();
      }
      const id = nextId++;
      posted.id = id;
      // A copy: transferring detaches the buffer, and capture reuses a source across faces.
      const copy = posted.bytes.slice();
      try {
        target.postMessage(
          { type: 'normalize', id, bytes: copy, request: posted.request },
          { transfer: [copy.buffer] },
        );
      } catch (error) {
        running = null;
        lose(posted, `the font could not be sent: ${String(error)}`);
        return pump();
      }
      // The deadline is this font's own: it starts now that the worker has it.
      posted.timer = setTimeout(() => {
        if (running !== posted) return;
        retire(`the font worker gave no answer for ${timeoutMs} ms`);
        pump();
      }, timeoutMs);
    });
  };

  return (bytes, request, call) => {
    const signal = call?.signal;
    if (signal?.aborted) return Promise.resolve(null);
    clearTimeout(idleTimer);
    return new Promise<NormalizedFont | null>((resolve, reject) => {
      const job: Job = {
        bytes,
        request,
        signal,
        onLost: call?.onLost,
        resolve,
        reject,
        settled: false,
      };
      signal?.addEventListener(
        'abort',
        () => {
          // Queued: never posted. Running: answered now, its reply ignored when it comes; its
          // deadline still stands, so a worker stuck on it is retired all the same.
          if (job.settled) return;
          job.settled = true;
          job.resolve(null);
        },
        { once: true },
      );
      queue.push(job);
      pump();
    });
  };
}
