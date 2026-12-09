import {
  reportImageDecodeComplete,
  reportImageDecodeEnqueued,
} from '@repo/renderer/render-core/instrumentation/renderInstrumentation';
import {
  RECORD,
  serialKey,
  type ImagePreparationReply,
  type ImagePreparationRequest,
} from './imagePreparationProtocol';

/** The canvas module's side of `raster_prep::remote`. */
export interface ImagePreparationModule {
  readonly HEAPU8: Uint8Array;
  _raster_prep_enable_remote(on: number): void;
  _raster_prep_job_words(): number;
  _raster_prep_take_jobs(): number;
  _raster_prep_jobs_len(): number;
  _raster_prep_take_retired(): number;
  _raster_prep_retired_len(): number;
  _raster_prep_answer_buffer(ticket: number, length: number): number;
  _raster_prep_complete(ticket: number): void;
}

export interface ImagePreparationWorker {
  postMessage(message: ImagePreparationRequest, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<ImagePreparationReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface ImagePreparationClient {
  /** Post the jobs and retirements of the frame just rendered. */
  pump(): void;
  /** Whether jobs are posted and not yet answered. */
  readonly busy: boolean;
  /**
   * Resolves `true` once every posted job is answered, `false` when that is
   * not coming soon: a worker failed to start, or the client was disposed.
   */
  whenIdle(): Promise<boolean>;
  dispose(): void;
}

/** A job the worker was running when it stopped this many times is failed. */
const CRASHES_PER_JOB = 2;
/** Longest wait before starting a worker again after it failed to start. */
const MAX_RESTART_DELAY_MS = 30_000;

const restartDelay = (failedStarts: number) =>
  failedStarts === 0
    ? 0
    : Math.min(1000 * 2 ** (failedStarts - 1), MAX_RESTART_DELAY_MS);

/**
 * Hand the canvas's image preparation to a worker (`imagePreparation.worker`).
 *
 * Jobs are handed over from the start; the worker holds them while its
 * module loads. After each frame `pump` posts the jobs render-core handed over,
 * with a registration's encoded bytes the first time the worker needs them,
 * and lets the worker drop the sources of registrations that are gone. Each
 * answer is copied into the canvas module, where the next frame finds it.
 *
 * A worker that stops is replaced, and every job it still owed is posted to
 * the new one with its bytes (a job keeps its registration, and so its bytes,
 * until it is answered). The worker runs jobs in the order posted, so the
 * oldest job it owes is the one it was running; a job running when two
 * workers stopped is answered with nothing, so that image shows its
 * placeholder rather than stopping every worker after it. A worker that stops
 * before saying it is ready failed to start: it is started again, waiting
 * longer each time.
 */
export function startImagePreparation(
  module: ImagePreparationModule,
  createWorker: () => ImagePreparationWorker,
): ImagePreparationClient {
  const words = module._raster_prep_job_words();
  /** Jobs posted and not yet answered, by ticket, in the order posted. */
  const outstanding = new Map<number, Uint32Array>();
  /** When each outstanding job was first posted, for the profiler. */
  const postedAt = new Map<number, number>();
  /** Registrations whose bytes the current worker holds. */
  const held = new Set<string>();
  /** How many workers stopped while running each job. */
  const crashes = new Map<number, number>();
  const idle: ((answered: boolean) => void)[] = [];
  let live = true;
  /** Consecutive workers that stopped before they were ready. */
  let failedStarts = 0;
  /** Whether the current worker's module is running. */
  let ready = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let worker: ImagePreparationWorker | null = null;

  function take(pointer: number, length: number): Uint32Array {
    return new Uint32Array(
      module.HEAPU8.slice(pointer, pointer + length * 4).buffer,
    );
  }

  function release(answered: boolean): void {
    for (const resolve of idle.splice(0)) resolve(answered);
  }

  function complete(ticket: number, result: ArrayBuffer | null): void {
    if (!outstanding.delete(ticket)) return;
    crashes.delete(ticket);
    reportImageDecodeComplete(performance.now() - postedAt.get(ticket)!);
    postedAt.delete(ticket);
    if (result) {
      const pointer = module._raster_prep_answer_buffer(
        ticket,
        result.byteLength,
      );
      module.HEAPU8.set(new Uint8Array(result), pointer);
    }
    module._raster_prep_complete(ticket);
    if (outstanding.size === 0) release(true);
  }

  function send(ticket: number, record: Uint32Array): void {
    const key = serialKey(
      record[RECORD.serialLow]!,
      record[RECORD.serialHigh]!,
    );
    let bytes: ArrayBuffer | null = null;
    if (!held.has(key)) {
      const pointer = record[RECORD.bytesPointer]!;
      bytes = module.HEAPU8.slice(
        pointer,
        pointer + record[RECORD.bytesLength]!,
      ).buffer;
      held.add(key);
    }
    worker!.postMessage(
      { type: 'run', ticket, record, bytes },
      bytes ? [bytes] : [],
    );
  }

  /** The job the current worker was running when it stopped, if it started. */
  const running = (named: number | undefined) =>
    named ?? (ready ? outstanding.keys().next().value : undefined);

  function start(): void {
    restartTimer = null;
    if (!live) return;
    let next: ImagePreparationWorker;
    try {
      next = createWorker();
    } catch {
      stopped(undefined);
      return;
    }
    worker = next;
    ready = false;
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') {
        ready = true;
        failedStarts = 0;
      } else if (data.type === 'broken') stopped(running(data.ticket));
      else complete(data.ticket, data.result);
    };
    worker.onerror = () => stopped(running(undefined));
    for (const [ticket, record] of outstanding) send(ticket, record);
  }

  /** The worker stopped while running job `job`, or before it was ready. */
  function stopped(job: number | undefined): void {
    if (!live) return;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      worker = null;
    }
    held.clear();
    if (job !== undefined && outstanding.has(job)) {
      const count = (crashes.get(job) ?? 0) + 1;
      crashes.set(job, count);
      if (count >= CRASHES_PER_JOB) complete(job, null);
    } else {
      failedStarts += 1;
      release(false);
    }
    restartTimer = setTimeout(start, restartDelay(failedStarts));
  }

  start();
  module._raster_prep_enable_remote(1);

  return {
    pump() {
      if (!live) return;
      const jobs = take(
        module._raster_prep_take_jobs(),
        module._raster_prep_jobs_len(),
      );
      for (let start = 0; start + words <= jobs.length; start += words) {
        const record = jobs.slice(start, start + words);
        const ticket = record[RECORD.ticket]!;
        outstanding.set(ticket, record);
        postedAt.set(ticket, performance.now());
        reportImageDecodeEnqueued();
        if (worker) send(ticket, record);
      }
      const retired = take(
        module._raster_prep_take_retired(),
        module._raster_prep_retired_len(),
      );
      for (let index = 0; index + 1 < retired.length; index += 2) {
        const serialLow = retired[index]!;
        const serialHigh = retired[index + 1]!;
        if (held.delete(serialKey(serialLow, serialHigh)))
          worker?.postMessage({ type: 'forget', serialLow, serialHigh }, []);
      }
    },
    get busy() {
      return outstanding.size > 0;
    },
    whenIdle() {
      if (outstanding.size === 0) return Promise.resolve(true);
      return new Promise((resolve) => idle.push(resolve));
    },
    dispose() {
      if (!live) return;
      live = false;
      if (restartTimer) clearTimeout(restartTimer);
      module._raster_prep_enable_remote(0);
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      }
      for (const posted of postedAt.values())
        reportImageDecodeComplete(performance.now() - posted);
      outstanding.clear();
      postedAt.clear();
      release(false);
    },
  };
}

/** The image preparation worker of the browser build. */
export function createImagePreparationWorker(): ImagePreparationWorker {
  return new Worker(new URL('./imagePreparation.worker.ts', import.meta.url), {
    type: 'module',
    name: 'image-preparation',
  }) as unknown as ImagePreparationWorker;
}
