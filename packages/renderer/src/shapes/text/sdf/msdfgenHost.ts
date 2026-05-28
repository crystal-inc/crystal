/**
 * msdfgen-wasm adapter — per-glyph incremental MSDF baking.
 *
 * Hides the upstream API's quirks (constructor that takes raw WASM bytes,
 * `loadFont` that REPLACES the loaded glyph set on each call, `getGlyph` that
 * throws for non-outlined codepoints, a public method with a typo'd name) and
 * exposes a stable interface the dynamic-SDF worker can drive one glyph at a
 * time.
 *
 * Why per-glyph + incremental:
 *   The dynamic SDF pipeline discovers needed glyphs as the user types. Each
 *   bake call should add exactly one bitmap to the running atlas without
 *   re-baking previously-baked glyphs. msdfgen-wasm's `loadFont(data, [chars])`
 *   couples parsing the TTF (FreeType) with selecting the charset — every call
 *   re-parses the whole font. Callers that know the full glyph set upfront
 *   SHOULD preload it via `loadFont(bytes, charset)` so the parse runs exactly
 *   once. `bakeGlyph` still lazily widens the in-loaded charset whenever it
 *   sees a codepoint outside the preloaded set, but that path (one extra parse
 *   per new codepoint) is now a fallback for callers that don't preload.
 *
 * Coordinate system encoding (verified against Spike 1 spike1-pixel-parity.ts):
 *   msdfgen-wasm bitmap layout: `width = round(dx*sdfSize + pxRange)`,
 *   `height = round(dy*sdfSize + pxRange)`, with `dx = right - left` and
 *   `dy = top - bottom` (all in NORMALIZED em fractions, NOT raw design units).
 *   Padding around the inked region is split — pxRange/2 on each side. The
 *   per-glyph metric offsets below use pxRange/2 accordingly.
 *
 *   PixiJS BitmapText draws each glyph at
 *       glyphTop = bt.y + (font.baseLineOffset + char.yOffset) * scale
 *   We encode `yOffset` as the STANDARD AngelCode BMFont value —
 *   `cellTopFromLineTop` (line top → tile top), NOT pre-compensated. PixiJS
 *   adds the font's own `baseLineOffset` itself, and the worker sets that to
 *   `lineHeight - ascender` (sdfWorker.ts). This is the same convention the
 *   bundled static atlas (loadStaticMsdfAtlas) and `baselineAlignment.ts`
 *   use, so glyphs from the two bakers share one baseline inside one
 *   BitmapFont. (Pre-subtracting baseLineOffset here — the old behavior —
 *   double-shifted worker-appended glyphs relative to static ones.)
 *
 *   Worked example for Inter Regular 'H' at sdfSize=64, pxRange=4 (FACTS
 *   captured via Spike 1):
 *     glyph.advance = 0.7431640625 → advance = 47.56 px
 *     glyph.left    = 0.087890625  → xOffset = 0.0879*64 - 2 = 3.625 px
 *     glyph.top     = 0.7275390625
 *     glyph.bottom  = 0.0
 *     dy = 0.7275390625 → bitmap.height = round(46.56 + 4) = 51 ✓
 *     basePx (ascenderY=0.96875 * 64) = 62.0
 *     cellTopFromLineTop = 62.0 - 46.56 - 2 = 13.44 px → yOffset = 13.44
 *
 * No explicit cleanup — `Msdfgen` holds a module-level WASM module and a
 * single font blob at a time; `loadFont` cycles the blob. Bitmap memory is
 * freed in-WASM during `generateBitmap` (see Msdfgen.js _destroyBitmap).
 */

import { Msdfgen, type Glyph } from 'msdfgen-wasm';

export interface MsdfgenHost {
  /**
   * Load a TTF into msdfgen. `initialCharset` preloads the glyph set so the
   * FreeType parse + charset selection (which `loadFont` couples) runs ONCE
   * for the whole bake instead of once per glyph. Callers with the full
   * codepoint set upfront should pass it; `bakeGlyph` still lazily widens for
   * any codepoint outside the preloaded set.
   */
  loadFont(ttfBytes: Uint8Array, initialCharset?: readonly number[]): Promise<FontHandle>;
}

export interface FontHandle {
  readonly metrics: FontMetrics;
  /**
   * Bake one glyph's MSDF bitmap. Returns null when the codepoint has no
   * outline (e.g. whitespace 0x20, soft hyphen 0xAD, missing glyphs) — the
   * caller is expected to skip those, since BMFont chars with zero-size
   * pages confuse PixiJS's BitmapText.
   */
  bakeGlyph(codepoint: number, opts: BakeOpts): BakeResult | null;
  /**
   * Replace the preloaded charset. Called automatically by `bakeGlyph` when
   * it sees an unknown codepoint, but exposed for prewarming (e.g. seed the
   * baker with a known used-set so the first batch of bakes avoids the
   * single-glyph reload churn).
   */
  setCharset(codepoints: readonly number[]): void;
}

export interface FontMetrics {
  /** Units-per-em. msdfgen-wasm reports normalized em fractions, so `upem = 1`. */
  upem: number;
  /** Baseline-to-line-top distance in em fractions (positive). */
  ascender: number;
  /** Baseline-to-line-bottom distance in em fractions (negative). */
  descender: number;
  /** Additional leading suggested by the font designer, in em fractions. */
  lineGap: number;
  /** Total line height in em fractions = ascender - descender + lineGap. */
  lineHeight: number;
}

export interface BakeOpts {
  /** Target tile size in pixels (e.g. 64). 1 em renders at sdfSize px. */
  sdfSize: number;
  /** Distance-field range in pixels (e.g. 4). */
  pxRange: number;
}

export interface BakeResult {
  /** Packed RGBA bytes (width × height × 4). Each pixel is 4 bytes RGBA. */
  bitmap: Uint8Array;
  /** Bitmap width in pixels (variable per glyph, NOT fixed sdfSize). */
  width: number;
  /** Bitmap height in pixels (variable per glyph, NOT fixed sdfSize). */
  height: number;
  /** Horizontal advance to the next glyph's pen position, in pixels. */
  advance: number;
  /** PixiJS BMFont-style xOffset: pen-relative left edge of the cell. */
  xOffset: number;
  /**
   * PixiJS-compensated yOffset: `cellTopFromLineTop - baseLineOffsetPx`.
   * PixiJS adds `font.baseLineOffset + char.yOffset` at render time, so the
   * baseLineOffset cancels and the cell top lands at the correct
   * `lineTop + cellTopFromLineTop` y position.
   */
  yOffset: number;
}

// Module-level cache: one Msdfgen instance per renderer (the WASM module is
// expensive to instantiate, ~1.15 MB binary). Subsequent createMsdfgenHost
// calls reuse it.
let cachedInstance: Promise<Msdfgen> | null = null;

function getMsdfgen(wasmBytes: ArrayBufferLike): Promise<Msdfgen> {
  const existing = cachedInstance;
  if (existing !== null) {
    return existing;
  }
  const fresh = Msdfgen.create(wasmBytes);
  cachedInstance = fresh;
  return fresh;
}

/**
 * Build an MsdfgenHost over a caller-provided WASM binary.
 *
 * Why caller-provided bytes: the WASM URL discovery mechanism differs by
 * environment. Production (Vite) uses `import wasmUrl from
 * 'msdfgen-wasm/wasm/msdfgen.wasm?url'` + `fetch(wasmUrl)`. Node tests use
 * `fs.readFile(node_modules/msdfgen-wasm/wasm/msdfgen.wasm)`. The adapter
 * stays environment-agnostic by taking the bytes as a parameter.
 */
export async function createMsdfgenHost(
  wasmBytes: ArrayBufferLike,
): Promise<MsdfgenHost> {
  const msdfgen = await getMsdfgen(wasmBytes);

  return {
    async loadFont(
      ttfBytes: Uint8Array,
      initialCharset: readonly number[] = [],
    ): Promise<FontHandle> {
      // Preload the full charset so the FreeType parse runs once. bakeGlyph
      // widens lazily only for codepoints outside this set (fallback path).
      let currentCharset: number[] = [...initialCharset];
      msdfgen.loadFont(ttfBytes, currentCharset);

      const raw = msdfgen.metrics;
      const metrics: FontMetrics = {
        upem: raw.emSize,
        ascender: raw.ascenderY,
        descender: raw.descenderY,
        // msdfgen-wasm reports lineHeight directly; derive lineGap from the
        // standard relation `lineHeight = ascender - descender + lineGap`.
        lineGap: raw.lineHeight - raw.ascenderY + raw.descenderY,
        lineHeight: raw.lineHeight,
      };

      function setCharset(codepoints: readonly number[]): void {
        currentCharset = [...codepoints];
        msdfgen.loadFont(ttfBytes, currentCharset);
      }

      function bakeGlyph(
        codepoint: number,
        opts: BakeOpts,
      ): BakeResult | null {
        if (!currentCharset.includes(codepoint)) {
          setCharset([...currentCharset, codepoint]);
        }

        let glyph: Glyph;
        try {
          glyph = msdfgen.getGlyph(codepoint);
        } catch {
          // "glyph not found" — codepoint not in cmap, OR has no outline
          // (whitespace 0x20, soft hyphen 0xAD, etc.). The dynamic SDF
          // pipeline handles whitespace via its own advance lookup; we
          // return null so the caller can skip atlas-packing this one.
          return null;
        }

        // NOTE: `computeGlpyhMsdfData` has a typo upstream — do NOT fix.
        const msdfData = msdfgen.computeGlpyhMsdfData(glyph, {
          size: opts.sdfSize,
          range: opts.pxRange,
          edgeColoring: 'simple',
          edgeThresholdAngle: 3,
        });
        const rawBitmap = msdfgen.generateBitmap(glyph, msdfData);
        if (rawBitmap.width === 0 || rawBitmap.height === 0) {
          // Empty outline (e.g. zero-width space). Same skip semantic as
          // the catch branch above.
          return null;
        }

        // Encode a STANDARD AngelCode BMFont yOffset: the distance from the
        // line top down to the glyph tile's top edge. PixiJS renders each
        // glyph at `font.baseLineOffset + char.yOffset` (it adds the font's
        // baseLineOffset itself), and the worker sets the font's
        // baseLineOffset = lineHeight - ascender (see sdfWorker.ts). So we do
        // NOT pre-subtract it here — that's the convention the static atlas
        // (loadStaticMsdfAtlas) and baselineAlignment.ts also use. `base`
        // (cell-top → baseline) = ascender; emSize is 1 (em fractions), so
        // `1 normalized = sdfSize px`.
        const basePx = (metrics.ascender / metrics.upem) * opts.sdfSize;
        // msdfgen-wasm puts pxRange/2 of padding on each side of the inked
        // region (bitmap width = inked + pxRange split evenly). The cell
        // top sits `pxRange/2` above the inked top.
        const halfRange = opts.pxRange / 2;
        const cellTopFromLineTop = basePx - glyph.top * opts.sdfSize - halfRange;

        // Bitmap.data is a Uint32Array but the underlying buffer is laid
        // out as RGBA bytes (see Bitmap.js + generateBitmap fill loop in
        // Msdfgen.js — `Uint8ClampedArray(output.buffer)` writes R/G/B/A
        // bytes per pixel). Reinterpret the same buffer as Uint8Array
        // without a copy.
        const rgba = new Uint8Array(
          rawBitmap.data.buffer,
          rawBitmap.data.byteOffset,
          rawBitmap.data.byteLength,
        );

        return {
          bitmap: rgba,
          width: rawBitmap.width,
          height: rawBitmap.height,
          advance: glyph.advance * opts.sdfSize,
          xOffset: glyph.left * opts.sdfSize - halfRange,
          yOffset: cellTopFromLineTop,
        };
      }

      return { metrics, bakeGlyph, setCharset };
    },
  };
}

/**
 * Test-only escape hatch: drop the cached Msdfgen instance so
 * `createMsdfgenHost` re-instantiates on the next call. Useful when a test
 * needs to verify the WASM-bytes-to-instance path itself.
 */
export function _resetMsdfgenHostCache(): void {
  cachedInstance = null;
}
