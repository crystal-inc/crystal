// Carries the ambient wawoff2 types into every consumer's program, not only this package's.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./wawoff2.d.ts" />
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import decompress from 'wawoff2/decompress.js';
import { CaptureLimitError } from '../capture-host';
import { DEFAULT_CAPTURE_LIMITS } from '../capture-limits';
import type { FontWasmLoaders } from './font-normalizer';
import { instanceWithHarfbuzz } from './harfbuzz-instance';

export interface NodeFontWasmLoaderOptions {
  /** Wall-clock deadline for one instancing worker; it is terminated when it passes. */
  instanceTimeoutMs?: number;
  /** Reads `harfbuzz-subset.wasm`; defaults to the harfbuzzjs install. A test seam. */
  readSubsetWasm?: () => Promise<Uint8Array>;
}

const readHarfbuzzSubsetWasm = (): Promise<Uint8Array> =>
  readFile(
    resolve(
      dirname(createRequire(import.meta.url).resolve('harfbuzzjs')),
      'harfbuzz-subset.wasm',
    ),
  );

// Font instancing is CPU work over untrusted bytes. A disposable worker enforces the deadline
// even while WASM is synchronous, and never blocks the caller's event loop. `__name` neutralizes
// the helper a keepNames transform may have woven into the serialized function. Coverage
// instrumentation (istanbul/v8 source rewriting) would break it the same way: the counters it
// injects reference module scope the eval'd worker does not have, so exclude this module and
// `harfbuzz-instance.ts` from any coverage transform.
const workerCode = String.raw`
const {parentPort,workerData}=require('node:worker_threads');
const __name=(fn)=>fn;
const instanceWithHarfbuzz=(${instanceWithHarfbuzz.toString()});
try{
  const hb=new WebAssembly.Instance(workerData.module).exports;
  hb.__wasm_call_ctors?.();
  const result=instanceWithHarfbuzz(hb,workerData.bytes,workerData.pins,workerData.maxBytes);
  if(result)parentPort.postMessage({bytes:result},[result.buffer]);
  else parentPort.postMessage({overBudget:true});
}catch(error){parentPort.postMessage({error:String(error)});}
`;

function runInstanceWorker(
  module: WebAssembly.Module,
  bytes: Uint8Array,
  pins: Readonly<Record<string, number>>,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolvePromise, reject) => {
    const worker = new Worker(workerCode, {
      eval: true,
      workerData: { module, bytes, pins, maxBytes },
      resourceLimits: {
        maxOldGenerationSizeMb: 32,
        maxYoungGenerationSizeMb: 8,
      },
    });
    let settled = false;
    const finish = (error?: Error, output?: Uint8Array) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else if (output) resolvePromise(output);
      else reject(new Error('Font worker returned no bytes'));
    };
    const timer = setTimeout(
      () => finish(new Error('Font instancing exceeded its deadline')),
      Math.max(1, timeoutMs),
    );
    worker.once(
      'message',
      (message: { error?: string; bytes?: Uint8Array; overBudget?: boolean }) =>
        finish(
          message.overBudget
            ? new CaptureLimitError('font instance exceeds the byte budget')
            : message.error
              ? new Error(message.error)
              : undefined,
          message.bytes,
        ),
    );
    worker.once('error', (error) =>
      finish(error instanceof Error ? error : new Error(String(error))),
    );
    worker.once('exit', () =>
      finish(new Error('Font instance worker exited before completion')),
    );
  });
}

/**
 * WOFF2 decoding in-process, harfbuzz instancing in a resource-limited, deadline-bound worker.
 * An instance larger than the caller's `maxBytes` rejects with `CaptureLimitError`; any other
 * instancing failure (including the deadline) resolves `null`.
 */
export function createNodeFontWasmLoaders(
  options: NodeFontWasmLoaderOptions = {},
): FontWasmLoaders {
  const timeoutMs =
    options.instanceTimeoutMs ?? DEFAULT_CAPTURE_LIMITS.maxEvaluateMs;
  const read = options.readSubsetWasm ?? readHarfbuzzSubsetWasm;
  // Owned by these loaders: compiled once, immutable, and never stale (the wasm ships with the
  // install). A failed read or compile is not kept, so the next call retries instead of
  // instancing failing for the loaders' lifetime — as the browser loaders do.
  let subsetModule: Promise<WebAssembly.Module> | undefined;
  const loadSubsetModule = (): Promise<WebAssembly.Module> =>
    (subsetModule ??= read()
      .then((bytes) => WebAssembly.compile(bytes as BufferSource))
      .catch((error: unknown) => {
        subsetModule = undefined;
        throw error;
      }));
  return {
    decompressWoff2: (bytes) => decompress(bytes),
    async instanceAxes(bytes, pins, maxBytes) {
      try {
        return await runInstanceWorker(
          await loadSubsetModule(),
          bytes,
          pins,
          maxBytes,
          timeoutMs,
        );
      } catch (error) {
        if (error instanceof CaptureLimitError) throw error;
        return null;
      }
    },
  };
}
