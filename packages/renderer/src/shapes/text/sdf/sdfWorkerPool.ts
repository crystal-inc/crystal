import type { SdfGenResponse } from './workerMessages';
import type { GenerateInput, SdfWorkerHost } from './sdfWorkerHost';
import {
  reportFontBakeEnqueued,
  reportFontBakeComplete,
} from '../../../render-core/renderInstrumentation';

export interface SdfWorkerPool {
  initWasm(bytes: ArrayBuffer): Promise<void>;
  generate(input: GenerateInput): Promise<SdfGenResponse>;
  destroy(): void;
}

/**
 * Wraps N `SdfWorkerHost` instances behind a font-affinity scheduler.
 * WASM init fans out to every worker (each worker owns its own
 * `WebAssembly.Memory` — no SharedArrayBuffer / COOP-COEP). Destroy tears
 * down all workers.
 *
 * Routing: each distinct `fontKey` is pinned to one worker. The first time
 * a key is seen it's assigned the next worker via a round-robin counter
 * (so distinct fonts still spread across the pool — preserves doc-open
 * parallelism where many fonts bake at once); every subsequent bake of
 * that same key routes to the same worker. This is what makes each
 * worker's 1-entry per-font cache land: a typing burst into one font
 * serializes onto one worker, reusing its already-loaded msdfgen +
 * harfbuzzjs handles instead of re-parsing on a cache-miss elsewhere.
 * Same-font serialization is intentional — msdfgen's single-font-module
 * constraint means same-font bakes SHOULD serialize; cross-font
 * parallelism (the real win) is preserved.
 *
 * Round-robin/affinity is sufficient for similar-sized batches; revisit
 * (work-stealing) only if observed worker-completion variance exceeds 2×.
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
  // fontKey → workerIndex. Grows with distinct fonts seen in a session
  // (plain string→number entries) — bounded by the fonts in use, no
  // eviction needed.
  const affinity = new Map<string, number>();
  return {
    async initWasm(bytes: ArrayBuffer): Promise<void> {
      await Promise.all(workers.map((w) => w.initWasm(bytes.slice(0))));
    },
    generate(input: GenerateInput): Promise<SdfGenResponse> {
      let index = affinity.get(input.fontKey);
      if (index === undefined) {
        // New font — assign the next worker round-robin so distinct fonts
        // fan out, then pin this key to it.
        index = nextIndex;
        nextIndex = (nextIndex + 1) % workers.length;
        affinity.set(input.fontKey, index);
      }
      // DEV-tools instrumentation: surface the worker-lane queue depth + bake
      // duration to the profiler's threads view. Cheap counter writes; the
      // profiler pulls a snapshot, nothing is pushed per bake.
      reportFontBakeEnqueued();
      const startMs = performance.now();
      const done = (): void => reportFontBakeComplete(performance.now() - startMs);
      return workers[index]!.generate(input).then(
        (res) => {
          done();
          return res;
        },
        (err: unknown) => {
          done();
          throw err;
        },
      );
    },
    destroy(): void {
      for (const w of workers) w.destroy();
    },
  };
}
