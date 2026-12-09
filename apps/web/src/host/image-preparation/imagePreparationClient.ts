import {
  RECORD,
  serialKey,
  type ImagePreparationAnswer,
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
}

export interface ImagePreparationWorker {
  postMessage(message: ImagePreparationRequest, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<ImagePreparationAnswer>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

export interface ImagePreparationClient {
  /** Post the jobs and retirements of the frame just rendered. */
  pump(): void;
  dispose(): void;
}

/**
 * Hand the canvas's image preparation to a worker (`imagePreparation.worker`).
 *
 * After each frame `pump` posts the jobs render-core handed over, with a
 * registration's encoded bytes the first time the worker needs them, and lets
 * the worker drop the sources of registrations that are gone. Each answer is
 * copied into the canvas module, where the next frame finds it. A record's
 * bytes stay valid in the module until its ticket completes, so a worker that
 * fails is replaced and every job it had is posted again, bytes included.
 */
export function startImagePreparation(
  module: ImagePreparationModule,
  createWorker: () => ImagePreparationWorker,
): ImagePreparationClient {
  const words = module._raster_prep_job_words();
  /** Jobs posted and not yet answered, by ticket. */
  const outstanding = new Map<number, Uint32Array>();
  /** Registrations whose bytes the current worker holds. */
  let held = new Set<string>();
  let disposed = false;
  let worker = connect();

  function connect(): ImagePreparationWorker {
    const next = createWorker();
    next.onmessage = (event) => answer(event.data);
    next.onerror = () => {
      if (disposed) return;
      next.terminate();
      held = new Set();
      worker = connect();
      for (const record of outstanding.values()) post(record);
    };
    return next;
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
    worker.postMessage(
      { type: 'run', ticket: record[RECORD.ticket]!, record, bytes },
      bytes ? [bytes] : [],
    );
  }

  function answer({ ticket, result }: ImagePreparationAnswer): void {
    if (disposed || !outstanding.delete(ticket)) return;
    if (!result) {
      module._raster_prep_complete(ticket, 0, 0);
      return;
    }
    const pointer = module._malloc(result.byteLength);
    try {
      module.HEAPU8.set(new Uint8Array(result), pointer);
      module._raster_prep_complete(ticket, pointer, result.byteLength);
    } finally {
      module._free(pointer);
    }
  }

  function take(pointer: number, length: number): Uint32Array {
    return new Uint32Array(
      module.HEAPU8.slice(pointer, pointer + length * 4).buffer,
    );
  }

  module._raster_prep_enable_remote(1);

  return {
    pump() {
      if (disposed) return;
      const jobs = take(
        module._raster_prep_take_jobs(),
        module._raster_prep_jobs_len(),
      );
      for (let start = 0; start + words <= jobs.length; start += words) {
        const record = jobs.slice(start, start + words);
        outstanding.set(record[RECORD.ticket]!, record);
        post(record);
      }
      const retired = take(
        module._raster_prep_take_retired(),
        module._raster_prep_retired_len(),
      );
      for (let index = 0; index + 1 < retired.length; index += 2) {
        const serialLow = retired[index]!;
        const serialHigh = retired[index + 1]!;
        held.delete(serialKey(serialLow, serialHigh));
        worker.postMessage({ type: 'forget', serialLow, serialHigh }, []);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      module._raster_prep_enable_remote(0);
      outstanding.clear();
      worker.terminate();
    },
  };
}

/** The image preparation worker of the browser build. */
export function createImagePreparationWorker(): ImagePreparationWorker {
  return new Worker(
    new URL('./imagePreparation.worker.ts', import.meta.url),
    { type: 'module', name: 'image-preparation' },
  ) as unknown as ImagePreparationWorker;
}
