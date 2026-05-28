/**
 * Worker entry for spike-3.
 *
 * Runs inside a Node worker_threads OS thread. Loads its own Msdfgen WASM
 * instance + font, bakes the assigned codepoint chunk synchronously, and posts
 * `{ baked, elapsedMs }` back to the main thread.
 *
 * Plain ESM (`.mjs`) instead of TypeScript: vitest's transform pipeline isn't
 * trivially reachable from a raw `new Worker(file)` call, and the worker
 * doesn't import any project source — it goes directly to `msdfgen-wasm` to
 * isolate the parallelism measurement from any vitest harness work.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

// The msdfgen-wasm ESM bundle (`dist/esm/index.js`) uses extensionless
// re-exports (`export * from "./Msdfgen"`) that Node ESM refuses to resolve.
// The CJS bundle handles its own extension-aware require chain, so we go
// through it explicitly. This is benchmark-only setup and doesn't affect
// production code, which goes through Vite's resolver.
const require = createRequire(import.meta.url);
const { Msdfgen } = require('msdfgen-wasm');

/**
 * Persistent worker:
 *   - On spawn: initialize WASM + load font ONCE, then post `ready`.
 *   - On every `{ cmd: 'bake', codepoints }` message: bake the batch and post
 *     back `{ baked, elapsedMs }`.
 *
 * Matches the production architecture, where workers are spun up at app boot
 * and reused for the lifetime of the session. The benchmark measures only the
 * bake step, not the worker bootstrap.
 */
async function init() {
  const { wasmBytes, ttfBytes, sdfSize, pxRange } = workerData;

  const msdfgen = await Msdfgen.create(wasmBytes.buffer.slice(
    wasmBytes.byteOffset,
    wasmBytes.byteOffset + wasmBytes.byteLength,
  ));

  // Loaded font is stateful; track the active charset so we can reload on
  // demand for repeat benchmark runs.
  let loaded = false;

  function bakeBatch(codepoints) {
    const cpArr = [...codepoints];
    // Preload the full assigned charset upfront — matches the production
    // pipeline (seed the baker with the eager subset before per-glyph
    // requests). Avoids charset-widening reloads inside the loop.
    msdfgen.loadFont(ttfBytes, cpArr);
    loaded = true;

    const t0 = performance.now();
    let baked = 0;
    for (const cp of cpArr) {
      let glyph;
      try {
        glyph = msdfgen.getGlyph(cp);
      } catch {
        // No outline (whitespace, missing). Skip — matches host adapter.
        continue;
      }
      // NOTE: upstream typo `computeGlpyhMsdfData` — must not be fixed.
      const data = msdfgen.computeGlpyhMsdfData(glyph, {
        size: sdfSize,
        range: pxRange,
        edgeColoring: 'simple',
        edgeThresholdAngle: 3,
      });
      const bmp = msdfgen.generateBitmap(glyph, data);
      if (bmp.width === 0 || bmp.height === 0) continue;
      baked += 1;
    }
    const elapsedMs = performance.now() - t0;
    return { baked, elapsedMs };
  }

  parentPort.on('message', (msg) => {
    try {
      if (msg.cmd === 'bake') {
        const result = bakeBatch(msg.codepoints);
        parentPort.postMessage({ kind: 'baked', ...result });
        return;
      }
      if (msg.cmd === 'shutdown') {
        parentPort.postMessage({ kind: 'bye' });
        process.exit(0);
        return;
      }
      parentPort.postMessage({ kind: 'error', error: `unknown cmd ${msg.cmd}` });
    } catch (err) {
      parentPort.postMessage({ kind: 'error', error: err?.message ?? String(err) });
    }
  });

  // Touch `loaded` so the linter doesn't whine about an unused tracking var.
  // The variable exists to make the lifecycle visible in the worker source.
  void loaded;

  parentPort.postMessage({ kind: 'ready' });
}

init().catch((err) => {
  parentPort.postMessage({ kind: 'error', error: err?.message ?? String(err) });
});
