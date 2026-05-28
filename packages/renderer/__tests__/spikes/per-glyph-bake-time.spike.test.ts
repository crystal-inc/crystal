import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMsdfgenHost } from '../../src/shapes/text/sdf/msdfgenHost';

const INTER_TTF = join(
  __dirname,
  '../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);

// Resolved via `find node_modules -path '*/msdfgen-wasm/wasm/msdfgen.wasm'`
// inside this worktree's pnpm-managed node_modules.
const WASM_PATH = join(
  __dirname,
  '../../../../node_modules/.pnpm/msdfgen-wasm@1.0.0/node_modules/msdfgen-wasm/wasm/msdfgen.wasm',
);

describe('Spike 2 — Per-glyph bake time benchmark', () => {
  it('Latin glyph p50 < 6ms, complex glyph p95 < 15ms', async () => {
    const wasmBuf = readFileSync(WASM_PATH);
    const ttfBuf = readFileSync(INTER_TTF);

    const wasmBytes = wasmBuf.buffer.slice(
      wasmBuf.byteOffset,
      wasmBuf.byteOffset + wasmBuf.byteLength,
    );
    const ttfBytes = new Uint8Array(
      ttfBuf.buffer.slice(
        ttfBuf.byteOffset,
        ttfBuf.byteOffset + ttfBuf.byteLength,
      ),
    );

    const host = await createMsdfgenHost(wasmBytes);
    const font = await host.loadFont(ttfBytes);

    // 200 Latin codepoints (printable ASCII + Latin-1 supplement).
    const latinCps: number[] = [];
    for (let cp = 0x20; cp < 0x100; cp++) latinCps.push(cp);

    // 100 complex codepoints (Cyrillic + combining marks).
    const complexCps: number[] = [];
    for (let cp = 0x0400; cp < 0x0464; cp++) complexCps.push(cp); // Cyrillic
    for (let cp = 0x0300; cp < 0x0334; cp++) complexCps.push(cp); // combining marks

    // Prewarm both charsets so the first sample doesn't pay the
    // full-charset-reload cost (which would skew p50/p95 toward the
    // implementation detail we already characterised in the host adapter).
    font.setCharset([...latinCps, ...complexCps]);

    const latinTimes: number[] = [];
    for (const cp of latinCps) {
      const t0 = performance.now();
      const result = font.bakeGlyph(cp, { sdfSize: 64, pxRange: 4 });
      const dt = performance.now() - t0;
      // Skip glyphs the baker reports as "no outline" (whitespace, soft
      // hyphen, missing). They're a constant-time early-return inside the
      // host and would artificially deflate the median.
      if (result !== null) latinTimes.push(dt);
    }

    const complexTimes: number[] = [];
    for (const cp of complexCps) {
      const t0 = performance.now();
      const result = font.bakeGlyph(cp, { sdfSize: 64, pxRange: 4 });
      const dt = performance.now() - t0;
      if (result !== null) complexTimes.push(dt);
    }

    latinTimes.sort((a, b) => a - b);
    complexTimes.sort((a, b) => a - b);

    const latinP50 = latinTimes[Math.floor(latinTimes.length * 0.5)]!;
    const latinP95 = latinTimes[Math.floor(latinTimes.length * 0.95)]!;
    const complexP50 = complexTimes[Math.floor(complexTimes.length * 0.5)]!;
    const complexP95 = complexTimes[Math.floor(complexTimes.length * 0.95)]!;

    console.log(
      `[spike-2] Latin (${latinTimes.length} glyphs)   p50=${latinP50.toFixed(2)}ms p95=${latinP95.toFixed(2)}ms`,
    );
    console.log(
      `[spike-2] Complex (${complexTimes.length} glyphs) p50=${complexP50.toFixed(2)}ms p95=${complexP95.toFixed(2)}ms`,
    );

    expect(latinP50).toBeLessThan(6);
    expect(complexP95).toBeLessThan(15);
  });
});
