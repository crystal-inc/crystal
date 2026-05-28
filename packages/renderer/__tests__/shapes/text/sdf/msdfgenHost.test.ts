import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { Msdfgen } from 'msdfgen-wasm';
import {
  createMsdfgenHost,
  _resetMsdfgenHostCache,
  type MsdfgenHost,
  type FontHandle,
} from '../../../../src/shapes/text/sdf/msdfgenHost';

const WASM_PATH = join(
  __dirname,
  '../../../../node_modules/msdfgen-wasm/wasm/msdfgen.wasm',
);
// Inter Variable TTF — canonical copy lives in apps/web/src/assets/fonts/
// (where Vite bundles it at runtime). Tests read directly from that location
// to avoid an 843KB duplicate; the asset is conceptually shared between the
// runtime entrypoint and the renderer's bake pipeline tests.
const INTER_TTF_PATH = join(
  __dirname,
  '../../../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);

function loadWasm(): ArrayBufferLike {
  const buf = readFileSync(WASM_PATH);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function loadInterTtf(): Uint8Array {
  const buf = readFileSync(INTER_TTF_PATH);
  return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

describe('createMsdfgenHost', () => {
  let host: MsdfgenHost;

  beforeAll(async () => {
    _resetMsdfgenHostCache();
    host = await createMsdfgenHost(loadWasm());
  });

  it('resolves to a host with loadFont', () => {
    expect(typeof host.loadFont).toBe('function');
  });

  it('loadFont returns a FontHandle with valid normalized-em metrics', async () => {
    const handle = await host.loadFont(loadInterTtf());
    expect(handle.metrics.upem).toBeGreaterThan(0);
    expect(handle.metrics.ascender).toBeGreaterThan(0);
    expect(handle.metrics.descender).toBeLessThan(0);
    expect(handle.metrics.lineHeight).toBeGreaterThan(0);
    // Standard relation: lineHeight = ascender - descender + lineGap
    expect(
      handle.metrics.ascender -
        handle.metrics.descender +
        handle.metrics.lineGap,
    ).toBeCloseTo(handle.metrics.lineHeight, 6);
  });

  it("bakes 'H' (0x48) at sdfSize=64, pxRange=4 with width=40, height=51 matching Spike 1", async () => {
    const handle = await host.loadFont(loadInterTtf());
    const result = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 });
    expect(result).not.toBeNull();
    if (result === null) return; // narrow for TS

    expect(result.width).toBe(40);
    expect(result.height).toBe(51);
    // Bitmap is packed RGBA: width × height × 4 bytes.
    expect(result.bitmap.byteLength).toBe(40 * 51 * 4);

    // advance for Inter Regular 'H' = 0.7431640625 * 64 ≈ 47.56 px
    expect(result.advance).toBeCloseTo(0.7431640625 * 64, 6);

    // xOffset = glyph.left*sdfSize - pxRange/2 = 0.087890625*64 - 2 ≈ 3.625
    expect(result.xOffset).toBeCloseTo(0.087890625 * 64 - 2, 6);

    // yOffset = (basePx - glyph.top*sdfSize - pxRange/2) - baseLineOffsetPx
    //         = (62.0 - 46.5625 - 2) - 15.4375
    //         ≈ -2.00
    const basePx = 0.96875 * 64; // ascenderY * sdfSize
    const lineHeightPx = 1.2099609375 * 64;
    const baseLineOffsetPx = lineHeightPx - basePx;
    const cellTopFromLineTop = basePx - 0.7275390625 * 64 - 2;
    expect(result.yOffset).toBeCloseTo(
      cellTopFromLineTop - baseLineOffsetPx,
      6,
    );
  });

  it('returns null for codepoints with no outline (soft hyphen U+00AD)', async () => {
    const handle = await host.loadFont(loadInterTtf());
    const result = handle.bakeGlyph(0x00ad, { sdfSize: 64, pxRange: 4 });
    expect(result).toBeNull();
  });

  it('produces identical bitmaps for the same codepoint baked twice (idempotent)', async () => {
    const handle = await host.loadFont(loadInterTtf());
    const r1 = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 });
    const r2 = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 });
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
    if (r1 === null || r2 === null) return;

    expect(r1.width).toBe(r2.width);
    expect(r1.height).toBe(r2.height);
    expect(r1.bitmap.byteLength).toBe(r2.bitmap.byteLength);

    // Byte-for-byte equality. Two bakes from the same source should be
    // deterministic — msdfgen-wasm's MSDF generator is a pure function of
    // glyph outline + options.
    for (let i = 0; i < r1.bitmap.byteLength; i++) {
      if (r1.bitmap[i] !== r2.bitmap[i]) {
        throw new Error(`bitmap byte ${i} differs: ${r1.bitmap[i]} vs ${r2.bitmap[i]}`);
      }
    }
  });

  it('produces variable bitmap dimensions for different codepoints', async () => {
    const handle = await host.loadFont(loadInterTtf());
    const h = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 }); // 'H'
    const i = handle.bakeGlyph(0x69, { sdfSize: 64, pxRange: 4 }); // 'i' (narrower + dotted)
    expect(h).not.toBeNull();
    expect(i).not.toBeNull();
    if (h === null || i === null) return;

    // 'H' is a wide tall cap (40 × 51 per spike). 'i' is narrow lowercase
    // with a dot — different dimensions in BOTH axes.
    expect(i.width).not.toBe(h.width);
    expect(i.height).not.toBe(h.height);
  });

  it('setCharset widens lazily — bakeGlyph adds new codepoints on demand', async () => {
    const handle = await host.loadFont(loadInterTtf());
    // First bake — codepoint not in initial empty charset, should still work.
    const r1 = handle.bakeGlyph(0x41, { sdfSize: 64, pxRange: 4 });
    expect(r1).not.toBeNull();
    // Second bake — different codepoint, also widens.
    const r2 = handle.bakeGlyph(0x42, { sdfSize: 64, pxRange: 4 });
    expect(r2).not.toBeNull();
    // Third — re-bake the first, should still work (charset preserved).
    const r3 = handle.bakeGlyph(0x41, { sdfSize: 64, pxRange: 4 });
    expect(r3).not.toBeNull();
  });

  it('returns a BakeResult with finite numeric metrics', async () => {
    const handle = await host.loadFont(loadInterTtf());
    const result = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 });
    expect(result).not.toBeNull();
    if (result === null) return;
    expect(Number.isFinite(result.advance)).toBe(true);
    expect(Number.isFinite(result.xOffset)).toBe(true);
    expect(Number.isFinite(result.yOffset)).toBe(true);
    expect(result.advance).toBeGreaterThan(0);
  });

  it('dispose() is a no-op safe to call', async () => {
    const handle = await host.loadFont(loadInterTtf());
    expect(() => handle.dispose()).not.toThrow();
  });
});

describe('loadFont charset preloading (one TTF parse per bake)', () => {
  // The wasm Msdfgen instance is cached module-level across the host, so a
  // single prototype spy observes every `loadFont` it makes regardless of
  // which FontHandle invoked it. We call through to the original so baking
  // still works against the real font.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses the TTF exactly once when the full charset is preloaded — no per-glyph re-parse', async () => {
    _resetMsdfgenHostCache();
    const host = await createMsdfgenHost(loadWasm());

    const loadFontSpy = vi.spyOn(Msdfgen.prototype, 'loadFont');

    // Preload A/B/C, then bake each. Without preloading, bakeGlyph's lazy
    // widen would call loadFont once per glyph (1 + 3 = 4 total). With the
    // preload, loadFont fires exactly once and the bakes hit it not at all.
    const charset = [0x41, 0x42, 0x43];
    const handle = await host.loadFont(loadInterTtf(), charset);
    expect(loadFontSpy).toHaveBeenCalledTimes(1);

    for (const cp of charset) {
      const result = handle.bakeGlyph(cp, { sdfSize: 64, pxRange: 4 });
      expect(result).not.toBeNull();
    }

    // Still exactly one parse after all three bakes.
    expect(loadFontSpy).toHaveBeenCalledTimes(1);
  });

  it('lazy-widen fallback still fires for codepoints outside the preloaded set', async () => {
    _resetMsdfgenHostCache();
    const host = await createMsdfgenHost(loadWasm());

    // Preload only A. The initial loadFont counts as one parse.
    const handle = await host.loadFont(loadInterTtf(), [0x41]);

    const loadFontSpy = vi.spyOn(Msdfgen.prototype, 'loadFont');
    // Baking A (preloaded) must NOT re-parse.
    expect(handle.bakeGlyph(0x41, { sdfSize: 64, pxRange: 4 })).not.toBeNull();
    expect(loadFontSpy).not.toHaveBeenCalled();

    // Baking Z (NOT preloaded) widens the charset → one extra parse.
    expect(handle.bakeGlyph(0x5a, { sdfSize: 64, pxRange: 4 })).not.toBeNull();
    expect(loadFontSpy).toHaveBeenCalledTimes(1);
  });
});

describe('FontHandle.bakeGlyph dimension formula', () => {
  let handle: FontHandle;

  beforeAll(async () => {
    _resetMsdfgenHostCache();
    const host = await createMsdfgenHost(loadWasm());
    handle = await host.loadFont(loadInterTtf());
  });

  it("matches round(dx * sdfSize + pxRange) for 'H' at sdfSize=64,pxRange=4", () => {
    // 'H' glyph bbox: dx = 0.6552734375 - 0.087890625 = 0.5673828125
    //                 dy = 0.7275390625 - 0 = 0.7275390625
    // round(0.567... * 64 + 4) = round(40.3) = 40
    // round(0.727... * 64 + 4) = round(50.6) = 51
    const result = handle.bakeGlyph(0x48, { sdfSize: 64, pxRange: 4 });
    expect(result?.width).toBe(40);
    expect(result?.height).toBe(51);
  });
});
