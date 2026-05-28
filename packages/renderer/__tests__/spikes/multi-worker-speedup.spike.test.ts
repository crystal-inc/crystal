/**
 * Spike 3 — Multi-worker speedup benchmark.
 *
 * The eager-subset font bake feature plans to fan glyph bakes across a small
 * pool of Web Workers (target: 4) so the cold-start cost of seeding an atlas
 * scales with available CPU cores instead of blocking the main thread for the
 * full sequential time. Before committing to that architecture we need to
 * confirm a basic premise: running msdfgen-wasm across N independent host
 * instances gives near-linear speedup with N.
 *
 * The acceptance criterion the broader plan cares about is "4 parallel hosts
 * ≥ 2.5× faster than 1 sequential host". Below that ratio the worker-pool
 * approach is the wrong shape and we'd need to redesign (single-worker with
 * deep job queue, off-thread batching with idle scheduling, etc.).
 *
 * # Why this spike is structured the way it is
 *
 * `msdfgenHost.bakeGlyph` is fully synchronous (it returns `BakeResult | null`,
 * not a Promise — see Spike 2 + the host source). On top of that, the host
 * keeps a module-level `cachedInstance` so every `createMsdfgenHost` call in
 * the same process reuses the same Msdfgen WASM module instance and the same
 * loaded font slot.
 *
 * That combination kills naive same-thread parallelism in Node:
 *
 *   - Sync calls + a single JS thread mean `Promise.all([bake, bake, ...])`
 *     resolves in serial order anyway; the microtasks just interleave between
 *     `await` points, never executing two bakes simultaneously.
 *   - The shared `cachedInstance` means even if we *could* run two hosts in
 *     parallel, they'd be mutating the same font's loaded-charset slot —
 *     `loadFont` "REPLACES the loaded glyph set on each call" (msdfgenHost.ts
 *     line 12-15). They'd corrupt each other.
 *
 * So the meaningful measurement isn't Node `Promise.all` — it's *real OS
 * threads*. We use Node `worker_threads` to spawn N workers, each running its
 * own V8 isolate with its own Msdfgen WASM instance and its own loaded font.
 * That's a structural mirror of the browser deployment: each Web Worker is its
 * own thread with its own JS heap and its own WASM linear memory.
 *
 * We also keep a same-thread Promise.all "control" measurement and log it as
 * a sanity check — it should come out roughly equal to the sequential time,
 * confirming the diagnosis. (If Promise.all *did* speed things up in Node, it
 * would mean msdfgen is silently yielding inside the WASM call, and our
 * architecture decision could be revisited.)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { createMsdfgenHost, _resetMsdfgenHostCache } from '../../src/shapes/text/sdf/msdfgenHost';

const INTER_TTF = join(
  __dirname,
  '../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);
const WASM_PATH = join(
  __dirname,
  '../../../../node_modules/.pnpm/msdfgen-wasm@1.0.0/node_modules/msdfgen-wasm/wasm/msdfgen.wasm',
);
const WORKER_PATH = join(__dirname, '_multi-worker-speedup.worker.mjs');

const WORKER_COUNT = 4;
const SDF_SIZE = 64;
const PX_RANGE = 4;

function buildCorpus(): number[] {
  const cps: number[] = [];
  // Latin + Latin-Ext, ~560 codepoints. Same range mix as the eager-subset
  // candidates (printable ASCII through Latin Extended-B).
  for (let cp = 0x20; cp < 0x250; cp++) cps.push(cp);
  return cps;
}

function chunk<T>(arr: readonly T[], n: number): T[][] {
  const out: T[][] = Array.from({ length: n }, () => []);
  arr.forEach((x, i) => out[i % n]!.push(x));
  return out;
}

async function bakeBatchInProcess(
  wasmBytes: ArrayBuffer,
  ttfBytes: Uint8Array,
  codepoints: readonly number[],
): Promise<number> {
  const host = await createMsdfgenHost(wasmBytes);
  const font = await host.loadFont(ttfBytes);
  font.setCharset([...codepoints]);
  let baked = 0;
  for (const cp of codepoints) {
    const r = font.bakeGlyph(cp, { sdfSize: SDF_SIZE, pxRange: PX_RANGE });
    if (r !== null) baked += 1;
  }
  return baked;
}

interface BakedMsg {
  kind: 'baked';
  baked: number;
  elapsedMs: number;
}
type WorkerMsg = BakedMsg | { kind: 'ready' } | { kind: 'error'; error: string } | { kind: 'bye' };

/**
 * Persistent worker handle. Mirrors the production architecture: workers are
 * spun up once at app boot and reused for the lifetime of the session, so the
 * benchmark should measure only `bake` round-trips, not the WASM-init cost.
 */
interface WorkerHandle {
  bake(codepoints: readonly number[]): Promise<BakedMsg>;
  shutdown(): Promise<void>;
}

function spawnWorker(wasmBytes: Uint8Array, ttfBytes: Uint8Array): Promise<WorkerHandle> {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER_PATH, {
      workerData: { wasmBytes, ttfBytes, sdfSize: SDF_SIZE, pxRange: PX_RANGE },
    });
    let pending: { resolve: (m: BakedMsg) => void; reject: (e: Error) => void } | null = null;
    let shutdownResolve: (() => void) | null = null;

    w.on('message', (msg: WorkerMsg) => {
      if (msg.kind === 'ready') {
        resolve({
          bake(codepoints) {
            return new Promise<BakedMsg>((res, rej) => {
              pending = { resolve: res, reject: rej };
              w.postMessage({ cmd: 'bake', codepoints });
            });
          },
          shutdown() {
            return new Promise<void>((res) => {
              shutdownResolve = res;
              w.postMessage({ cmd: 'shutdown' });
            });
          },
        });
        return;
      }
      if (msg.kind === 'baked') {
        pending?.resolve(msg);
        pending = null;
        return;
      }
      if (msg.kind === 'bye') {
        shutdownResolve?.();
        shutdownResolve = null;
        return;
      }
      if (msg.kind === 'error') {
        const err = new Error(msg.error);
        if (pending) {
          pending.reject(err);
          pending = null;
        } else {
          reject(err);
        }
        return;
      }
    });
    w.on('error', (err) => {
      if (pending) {
        pending.reject(err);
        pending = null;
      } else {
        reject(err);
      }
    });
    w.on('exit', () => {
      shutdownResolve?.();
      shutdownResolve = null;
    });
  });
}

describe('Spike 3 — Multi-worker speedup', () => {
  it(
    `${WORKER_COUNT} parallel worker_threads ≥ 2.5× faster than 1-host sequential`,
    async () => {
      const wasmBuf = readFileSync(WASM_PATH);
      const ttfBuf = readFileSync(INTER_TTF);

      // `Buffer` is a Node-ism that satisfies the `Uint8Array` shape but copies
      // when sent across worker boundaries. Strip down to plain typed arrays so
      // we're benchmarking msdfgen + structured clone, not Buffer accounting.
      const wasmU8 = new Uint8Array(wasmBuf.buffer.slice(
        wasmBuf.byteOffset,
        wasmBuf.byteOffset + wasmBuf.byteLength,
      ));
      const ttfU8 = new Uint8Array(ttfBuf.buffer.slice(
        ttfBuf.byteOffset,
        ttfBuf.byteOffset + ttfBuf.byteLength,
      ));
      const wasmAB = wasmU8.buffer;

      const corpus = buildCorpus();
      const chunks = chunk(corpus, WORKER_COUNT);

      // ---- Sequential (1 host, in-process) ----
      _resetMsdfgenHostCache();
      const t0 = performance.now();
      const sequentialBaked = await bakeBatchInProcess(wasmAB, ttfU8, corpus);
      const seqMs = performance.now() - t0;

      // ---- Same-thread Promise.all (control / sanity check) ----
      // Expected to be ≈ seqMs because bakeGlyph is sync + the host caches a
      // single WASM instance. Logged for diagnostic visibility.
      _resetMsdfgenHostCache();
      const t1 = performance.now();
      const concurrentBaked = (
        await Promise.all(
          chunks.map((c) => bakeBatchInProcess(wasmAB, ttfU8, c)),
        )
      ).reduce((s, n) => s + n, 0);
      const sameThreadParMs = performance.now() - t1;

      // ---- Real parallel (N persistent worker_threads) ----
      // Spawn workers up-front (mirrors production: workers are created at app
      // boot, not per bake batch). Prewarm each with a tiny throwaway batch so
      // we don't measure first-message Node-module-resolution overhead on the
      // hot path. The prewarm corpus is small + disjoint so it doesn't pollute
      // the timed measurement's font state.
      const workers = await Promise.all(
        chunks.map(() => spawnWorker(wasmU8, ttfU8)),
      );
      try {
        // Prewarm: load font, bake 4 trivial glyphs. The next loadFont call
        // (in the timed bake below) cycles the font slot, so this state
        // doesn't carry over.
        await Promise.all(workers.map((w) => w.bake([0x41, 0x42, 0x43, 0x44])));

        const t2 = performance.now();
        const workerResults = await Promise.all(
          workers.map((w, i) => w.bake(chunks[i]!)),
        );
        const parMs = performance.now() - t2;
        const workerBakedTotal = workerResults.reduce((s, r) => s + r.baked, 0);
        const slowestWorkerMs = Math.max(...workerResults.map((r) => r.elapsedMs));

        const speedup = seqMs / parMs;
        const sameThreadRatio = seqMs / sameThreadParMs;

        // eslint-disable-next-line no-console
        console.log(
          `[spike-3] corpus=${corpus.length} (baked seq=${sequentialBaked}, same-thread=${concurrentBaked}, workers=${workerBakedTotal})`,
        );
        // eslint-disable-next-line no-console
        console.log(
          `[spike-3] Sequential (1 host):              ${seqMs.toFixed(0)}ms`,
        );
        // eslint-disable-next-line no-console
        console.log(
          `[spike-3] Same-thread Promise.all (${WORKER_COUNT}-way): ${sameThreadParMs.toFixed(0)}ms  (ratio ${sameThreadRatio.toFixed(2)}× — expected ≈1× because bakeGlyph is sync)`,
        );
        // eslint-disable-next-line no-console
        console.log(
          `[spike-3] worker_threads (${WORKER_COUNT}-way):           ${parMs.toFixed(0)}ms  (slowest worker self-reported ${slowestWorkerMs.toFixed(0)}ms)`,
        );
        // eslint-disable-next-line no-console
        console.log(
          `[spike-3] SPEEDUP (worker_threads vs sequential):  ${speedup.toFixed(2)}×`,
        );

        // Sanity: the parallel runs touched the same corpus the sequential run
        // did, modulo whitespace/no-outline glyphs being null-returned. They
        // should all agree on the baked count.
        expect(workerBakedTotal).toBe(sequentialBaked);
        expect(concurrentBaked).toBe(sequentialBaked);

        // Acceptance — 4 OS threads must give ≥ 2.5× over the sequential
        // baseline. CI hosts vary, so we leave ~37% headroom under linear (4×)
        // for scheduler overhead, WASM duplication, and structured-clone cost.
        expect(speedup).toBeGreaterThanOrEqual(2.5);
      } finally {
        await Promise.all(workers.map((w) => w.shutdown()));
      }
    },
    120_000,
  );
});
