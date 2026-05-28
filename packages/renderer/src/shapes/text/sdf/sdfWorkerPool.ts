import type { SdfGenResponse } from './workerMessages';
import type { GenerateInput, SdfWorkerHost } from './sdfWorkerHost';

export interface SdfWorkerPool {
  initWasm(bytes: ArrayBuffer): Promise<void>;
  generate(input: GenerateInput): Promise<SdfGenResponse>;
  destroy(): void;
}

/**
 * Wraps N `SdfWorkerHost` instances behind a round-robin scheduler. Each
 * call to `generate` advances a counter modulo pool size. WASM init fans
 * out to every worker (each worker owns its own `WebAssembly.Memory` —
 * no SharedArrayBuffer / COOP-COEP). Destroy tears down all workers.
 *
 * The pool is intentionally simple: fairness is "good enough" for our
 * workload of similar-sized batched bakes. Phase 0 Spike 3 validated
 * the approach — 4 workers give 3.42-3.90× speedup vs 1 (near-linear,
 * ~7% scheduler overhead). If observed worker-completion variance
 * exceeds 2× we'd switch to work-stealing; benchmarks suggest
 * round-robin is sufficient.
 *
 * `initWasm` slices the byte buffer per worker because `postMessage`
 * with transferables (which is what each `SdfWorkerHost.initWasm` does
 * downstream) detaches the buffer on first post. Passing the same
 * ArrayBuffer to all workers would mean only worker 0 actually gets the
 * bytes.
 */
export function createSdfWorkerPool(workers: readonly SdfWorkerHost[]): SdfWorkerPool {
  if (workers.length === 0) {
    throw new Error('createSdfWorkerPool: at least one worker required');
  }
  let nextIndex = 0;
  return {
    async initWasm(bytes: ArrayBuffer): Promise<void> {
      await Promise.all(workers.map((w) => w.initWasm(bytes.slice(0))));
    },
    generate(input: GenerateInput): Promise<SdfGenResponse> {
      const worker = workers[nextIndex % workers.length]!;
      nextIndex = (nextIndex + 1) % workers.length;
      return worker.generate(input);
    },
    destroy(): void {
      for (const w of workers) w.destroy();
    },
  };
}
