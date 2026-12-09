/// <reference lib="webworker" />
/**
 * The canvas's image preparation worker: a second instance of render-core's
 * wasm, with no canvas, that decodes and resamples images with the code a
 * native preparation thread runs (`raster_prep::remote`). It keeps each
 * registration's decoded source for the next job, so the canvas's main thread
 * never decodes, resamples or holds a full-size photo.
 *
 * Jobs that arrive while the module starts wait for it. It says `broken`
 * when the module could not start or stopped: a wasm panic aborts the
 * module, and every later call would throw.
 */
import createRenderCore from '@repo/render-core/dist/render_core.js';
import renderCoreWasm from '@repo/render-core/dist/render_core.wasm?url';
import {
  RECORD,
  type ImagePreparationReply,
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

function reply(message: ImagePreparationReply, transfer: Transferable[] = []) {
  scope.postMessage(message, transfer);
}

async function start(): Promise<PreparationModule> {
  const response = await fetch(new URL(renderCoreWasm, import.meta.url));
  if (!response.ok) throw new Error(`render_core.wasm: HTTP ${response.status}`);
  const wasmBinary = await response.arrayBuffer();
  const create = createRenderCore as unknown as (
    options: Record<string, unknown>,
  ) => Promise<PreparationModule>;
  return create({ wasmBinary });
}

/** Copy `bytes` into the module; `0` when its heap cannot hold them. */
function copyIn(module: PreparationModule, bytes: Uint8Array): number {
  const pointer = module._malloc(bytes.byteLength);
  if (pointer !== 0) module.HEAPU8.set(bytes, pointer);
  return pointer;
}

/** The answer to one job: its result, or `null` when there is none. */
function run(
  module: PreparationModule,
  message: Extract<ImagePreparationRequest, { type: 'run' }>,
): ArrayBuffer | null {
  const { record, bytes } = message;
  const low = record[RECORD.serialLow]!;
  const high = record[RECORD.serialHigh]!;
  if (bytes && module._raster_prep_service_has(low, high) === 0) {
    const pointer = copyIn(module, new Uint8Array(bytes));
    if (pointer === 0) return null;
    module._raster_prep_service_put(low, high, pointer, bytes.byteLength);
    module._free(pointer);
  }
  const words = module._raster_prep_job_words();
  const recordPointer = copyIn(
    module,
    new Uint8Array(record.buffer, record.byteOffset, words * 4),
  );
  if (recordPointer === 0) return null;
  const result = module._raster_prep_service_run(recordPointer);
  module._free(recordPointer);
  if (result === 0) return null;
  const length = module._raster_prep_result_len();
  return module.HEAPU8.slice(result, result + length).buffer;
}

let broken = false;
const ready: Promise<PreparationModule | null> = start().catch(
  () => {
    broken = true;
    reply({ type: 'broken' });
    return null;
  },
);

// Jobs run one at a time, in the order the canvas asked for them.
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (event: MessageEvent<ImagePreparationRequest>) => {
  const message = event.data;
  queue = queue.then(async () => {
    const module = await ready;
    if (!module || broken) return;
    try {
      if (message.type === 'forget') {
        module._raster_prep_service_forget(
          message.serialLow,
          message.serialHigh,
        );
        return;
      }
      const result = run(module, message);
      reply(
        { type: 'answer', ticket: message.ticket, result },
        result ? [result] : [],
      );
    } catch {
      // The module aborted (a panic): nothing it holds can be trusted again.
      broken = true;
      reply({ type: 'broken' });
    }
  });
};
