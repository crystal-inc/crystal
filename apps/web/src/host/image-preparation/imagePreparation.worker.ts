/// <reference lib="webworker" />
/**
 * The canvas's image preparation worker: a second instance of render-core's
 * wasm, with no canvas, that decodes and resamples images with the code a
 * native preparation thread runs (`raster_prep::remote`). It keeps each
 * registration's decoded source for the next job, so the canvas's main thread
 * never decodes, resamples or holds a full-size photo.
 */
import createRenderCore from '@repo/render-core/dist/render_core.js';
import renderCoreWasm from '@repo/render-core/dist/render_core.wasm?url';
import {
  RECORD,
  type ImagePreparationAnswer,
  type ImagePreparationRequest,
} from './imagePreparationProtocol';

interface PreparationModule {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _raster_prep_job_words(): number;
  _raster_prep_service_has(low: number, high: number): number;
  _raster_prep_service_put(
    low: number,
    high: number,
    pointer: number,
    length: number,
  ): void;
  _raster_prep_service_forget(low: number, high: number): void;
  _raster_prep_service_run(record: number): number;
  _raster_prep_result_len(): number;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

const ready: Promise<PreparationModule> = (async () => {
  const response = await fetch(new URL(renderCoreWasm, import.meta.url));
  if (!response.ok) throw new Error(`render_core.wasm: HTTP ${response.status}`);
  const wasmBinary = await response.arrayBuffer();
  const create = createRenderCore as unknown as (
    options: Record<string, unknown>,
  ) => Promise<PreparationModule>;
  return create({ wasmBinary });
})();

function run(
  module: PreparationModule,
  message: Extract<ImagePreparationRequest, { type: 'run' }>,
): ArrayBuffer | null {
  const { record, bytes } = message;
  const low = record[RECORD.serialLow]!;
  const high = record[RECORD.serialHigh]!;
  if (bytes && module._raster_prep_service_has(low, high) === 0) {
    const pointer = module._malloc(bytes.byteLength);
    try {
      module.HEAPU8.set(new Uint8Array(bytes), pointer);
      module._raster_prep_service_put(low, high, pointer, bytes.byteLength);
    } finally {
      module._free(pointer);
    }
  }
  const words = module._raster_prep_job_words();
  const recordPointer = module._malloc(words * 4);
  try {
    module.HEAPU8.set(
      new Uint8Array(record.buffer, record.byteOffset, words * 4),
      recordPointer,
    );
    const result = module._raster_prep_service_run(recordPointer);
    if (result === 0) return null;
    const length = module._raster_prep_result_len();
    return module.HEAPU8.slice(result, result + length).buffer;
  } finally {
    module._free(recordPointer);
  }
}

// Jobs run one at a time, in the order the canvas asked for them.
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (event: MessageEvent<ImagePreparationRequest>) => {
  const message = event.data;
  queue = queue.then(async () => {
    const module = await ready;
    if (message.type === 'forget') {
      module._raster_prep_service_forget(message.serialLow, message.serialHigh);
      return;
    }
    let result: ArrayBuffer | null = null;
    try {
      result = run(module, message);
    } catch {
      result = null;
    }
    const answer: ImagePreparationAnswer = { ticket: message.ticket, result };
    scope.postMessage(answer, result ? [result] : []);
  });
};
