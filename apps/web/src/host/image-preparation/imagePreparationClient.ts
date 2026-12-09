import {
  RECORD,
  serialKey,
  type ImagePreparationReply,
  type ImagePreparationRequest,
} from './imagePreparationProtocol';

/** The canvas module's side of `raster_prep::remote`. */
export interface ImagePreparationModule {
  readonly HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _raster_prep_enable_remote(on: number): void;
  _raster_prep_job_words(): number;
  _raster_prep_take_jobs(): number;
  _raster_prep_jobs_len(): number;
  _raster_prep_take_retired(): number;
  _raster_prep_retired_len(): number;
  _raster_prep_complete(ticket: number, pointer: number, length: number): void;
  _raster_prep_abandon(ticket: number): void;
}

export interface ImagePreparationWorker {
  postMessage(message: ImagePreparationRequest, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<ImagePreparationReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface ImagePreparationClient {
  /** Whether the worker still prepares images; once given up, never again. */
  readonly active: boolean;
  /** Post the jobs and retirements of the frame just rendered. */
  pump(): void;
  dispose(): void;
}

/**
 * Hand the canvas's image preparation to a worker (`imagePreparation.worker`).
 *
 * Jobs are handed over from the start; the worker holds them while its
 * module loads. After each frame `pump` posts the jobs render-core handed over, with a registration's
 * encoded bytes the first time the worker needs them, and lets the worker
 * drop the sources of registrations that are gone. Each answer is copied
 * into the canvas module, where the next frame finds it.
 *
 * A worker that cannot start or stops is given up for good: render-core
 * prepares inline again, and every job it still owed is handed back
 * (`_raster_prep_abandon`) to be prepared that way. `null` when no worker
 * can be created at all.
 */
export function startImagePreparation(
  module: ImagePreparationModule,
  createWorker: () => ImagePreparationWorker,
): ImagePreparationClient | null {
  let worker: ImagePreparationWorker;
  try {
    worker = createWorker();
  } catch {
    return null;
  }
  const words = module._raster_prep_job_words();
  /** Tickets posted and not yet answered. */
  const outstanding = new Set<number>();
  /** Registrations whose bytes the worker holds. */
  const held = new Set<string>();
  let live = true;

  function take(pointer: number, length: number): Uint32Array {
    return new Uint32Array(
      module.HEAPU8.slice(pointer, pointer + length * 4).buffer,
    );
  }

  function takeJobs(): Uint32Array {
    return take(
      module._raster_prep_take_jobs(),
      module._raster_prep_jobs_len(),
    );
  }

  function stop(): void {
    live = false;
    module._raster_prep_enable_remote(0);
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  }

  function giveUp(): void {
    if (!live) return;
    stop();
    const jobs = takeJobs();
    for (let start = 0; start + words <= jobs.length; start += words)
      outstanding.add(jobs[start + RECORD.ticket]!);
    for (const ticket of outstanding) module._raster_prep_abandon(ticket);
    outstanding.clear();
  }

  function answer(ticket: number, result: ArrayBuffer | null): void {
    if (!outstanding.delete(ticket)) return;
    const pointer = result ? module._malloc(result.byteLength) : 0;
    if (!result || pointer === 0) {
      module._raster_prep_complete(ticket, 0, 0);
      return;
    }
    module.HEAPU8.set(new Uint8Array(result), pointer);
    module._raster_prep_complete(ticket, pointer, result.byteLength);
    module._free(pointer);
  }

  function post(record: Uint32Array): void {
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
    const ticket = record[RECORD.ticket]!;
    outstanding.add(ticket);
    worker.postMessage(
      { type: 'run', ticket, record, bytes },
      bytes ? [bytes] : [],
    );
  }

  worker.onmessage = ({ data }) => {
    if (data.type === 'broken') giveUp();
    else answer(data.ticket, data.result);
  };
  worker.onerror = giveUp;
  module._raster_prep_enable_remote(1);

  return {
    get active() {
      return live;
    },
    pump() {
      if (!live) return;
      const jobs = takeJobs();
      for (let start = 0; start + words <= jobs.length; start += words)
        post(jobs.slice(start, start + words));
      const retired = take(
        module._raster_prep_take_retired(),
        module._raster_prep_retired_len(),
      );
      for (let index = 0; index + 1 < retired.length; index += 2) {
        const serialLow = retired[index]!;
        const serialHigh = retired[index + 1]!;
        if (held.delete(serialKey(serialLow, serialHigh)))
          worker.postMessage({ type: 'forget', serialLow, serialHigh }, []);
      }
    },
    dispose() {
      if (live) stop();
      outstanding.clear();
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
