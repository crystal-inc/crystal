/// <reference lib="webworker" />
/**
 * The canvas's image preparation worker: a second instance of render-core's
 * wasm, with no canvas, that decodes and resamples images with the code a
 * native preparation thread runs (`raster_prep::remote`). It keeps each
 * registration's decoded source for the next job, so the canvas's main thread
 * neither decodes nor resamples it, nor holds it at full size.
 *
 * Jobs that arrive while the module starts wait for it. It says `ready` once
 * the module runs, and `broken`, with the job it was running, when the module
 * could not start, stopped (a wasm panic aborts it and every later call
 * throws) or has no room left on its heap; the canvas then replaces it.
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
  _raster_prep_result_release(): void;
}

const scope = self as unknown as DedicatedWorkerGlobalScope;

function reply(message: ImagePreparationReply, transfer: Transferable[] = []) {
  scope.postMessage(message, transfer);
}

async function start(): Promise<PreparationModule> {
  const response = await fetch(new URL(renderCoreWasm, import.meta.url));
  if (!response.ok)
    throw new Error(`render_core.wasm: HTTP ${response.status}`);
  const wasmBinary = await response.arrayBuffer();
  const create = createRenderCore as unknown as (
    options: Record<string, unknown>,
  ) => Promise<PreparationModule>;
  return create({ wasmBinary });
}

/** Copy `bytes` into the module; throws when its heap cannot hold them. */
function copyIn(module: PreparationModule, bytes: Uint8Array): number {
  const pointer = module._malloc(bytes.byteLength);
  if (pointer === 0) throw new Error('image preparation: heap exhausted');
  module.HEAPU8.set(bytes, pointer);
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
    module._raster_prep_service_put(low, high, pointer, bytes.byteLength);
    module._free(pointer);
  }
  const words = module._raster_prep_job_words();
  const recordPointer = copyIn(
    module,
    new Uint8Array(record.buffer, record.byteOffset, words * 4),
  );
  const result = module._raster_prep_service_run(recordPointer);
  module._free(recordPointer);
  if (result === 0) return null;
  const length = module._raster_prep_result_len();
  const answer = module.HEAPU8.slice(result, result + length).buffer;
  module._raster_prep_result_release();
  return answer;
}

let broken = false;
const ready: Promise<PreparationModule | null> = start().then(
  (module) => {
    reply({ type: 'ready' });
    return module;
  },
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
      // The module aborted (a panic) or its heap is full: nothing it holds
      // can be trusted again.
      broken = true;
      reply(
        message.type === 'run'
          ? { type: 'broken', ticket: message.ticket }
          : { type: 'broken' },
      );
    }
  });
};
