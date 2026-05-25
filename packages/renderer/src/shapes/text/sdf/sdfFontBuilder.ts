import { BitmapFont, BufferImageSource, Cache, Texture } from 'pixi.js';
import { registerMsdfFont } from '../msdf';
import type { SdfGlyphMetrics } from './workerMessages';

// Convention from sdfPrewarm: `${family}-${weight}-${normal|italic}-MSDF`.
// E.g. 'Roboto-700-italic-MSDF' → family='Roboto', weight=700, italic=true.
function deriveCssFamily(bitmapFontFamily: string): string {
  return bitmapFontFamily.replace(/-\d+-(normal|italic)-MSDF$/, '');
}
function deriveCssWeight(bitmapFontFamily: string): number {
  const m = bitmapFontFamily.match(/-(\d+)-(normal|italic)-MSDF$/);
  return m ? parseInt(m[1]!, 10) : 400;
}
function deriveItalic(bitmapFontFamily: string): boolean {
  return /-italic-MSDF$/.test(bitmapFontFamily);
}

export interface BuildDynamicBitmapFontInput {
  /** PixiJS BitmapFont fontFamily — caller-controlled, used for BitmapText lookup. */
  fontFamily: string;
  /**
   * Unicode codepoints aligned 1:1 with `glyphIds` (same index = same
   * glyph). PixiJS BitmapText shapes input text character-by-character and
   * looks up each via `chars[codepoint]` — so the chars dict MUST be keyed
   * by codepoint, NOT by glyph id, or BitmapText reports zero-width glyphs
   * and paints blank.
   */
  codepoints: readonly number[];
  glyphIds: readonly number[];
  metrics: readonly SdfGlyphMetrics[];
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  sdfSize: number;
  pxRange: number;
  /** Font-level metrics from the source font's head/hhea tables. */
  lineHeight: number;
  fontSize: number;
  baseLineOffset: number;
  pageWidth: number;
  pageHeight: number;
}

export interface BuildDynamicBitmapFontResult {
  font: BitmapFont;
  texture: Texture;
}

/**
 * Pack the worker's SDF tiles into a single GPU page texture and assemble
 * a PixiJS BitmapFont, then register it under PixiJS's `Cache` so
 * `new BitmapText({ style: { fontFamily } })` resolves to it (and PixiJS
 * routes the draw through SdfShader because `distanceField.type === 'msdf'`).
 *
 * Registration shape: `Cache.set(`${fontFamily}-bitmap`, font)` — same key
 * shape PixiJS's own `bitmapFontCachePlugin` writes after `Assets.load(...)`
 * resolves an `.fnt`, so the dynamic SDF path lands in the same cache slot
 * as the Stage-A static MSDF path. `BitmapFontManager` has no public
 * "register a pre-built font" API in v8 (its `install(options)` always
 * generates from style); the cache is the documented surface.
 *
 * Page layout: simple grid (sdfSize × sdfSize cells), enough for ~ (pageW/sdfSize) ²
 * glyphs per page. Caller is responsible for splitting across pages if glyph
 * count exceeds capacity — Stage B's sdfBitmapFontStore handles that.
 */
export function buildDynamicBitmapFont(input: BuildDynamicBitmapFontInput): BuildDynamicBitmapFontResult {
  const { sdfSize, pageWidth, pageHeight, codepoints, glyphIds, metrics, offsets, sdfBitmaps } = input;
  if (codepoints.length !== glyphIds.length) {
    throw new Error(
      `buildDynamicBitmapFont: codepoints/glyphIds length mismatch (${codepoints.length} vs ${glyphIds.length})`,
    );
  }
  const cellsPerRow = Math.floor(pageWidth / sdfSize);
  if (glyphIds.length > cellsPerRow * Math.floor(pageHeight / sdfSize)) {
    throw new Error(`buildDynamicBitmapFont: ${glyphIds.length} glyphs exceed single-page capacity`);
  }

  // RGBA8 page; copy the worker's RGB tiles row by row, expanding to RGBA with alpha=255.
  const pageBytes = new Uint8Array(pageWidth * pageHeight * 4);

  // PERF FIX (deviates from plan): hoist the typed-array view on `sdfBitmaps`
  // out of the inner per-pixel loop. The spec wraps `new Uint8Array(sdfBitmaps)`
  // inside the col loop, allocating a fresh view 12288× per glyph (64×64×3).
  // One view per call is sufficient — the underlying ArrayBuffer is the same.
  const src = new Uint8Array(sdfBitmaps);

  const chars: Record<string, {
    id: number; page: number; x: number; y: number;
    width: number; height: number;
    xOffset: number; yOffset: number; xAdvance: number; letter: string;
  }> = {};

  for (let i = 0; i < glyphIds.length; i++) {
    const cp = codepoints[i]!;
    const m = metrics[i]!;
    const cellX = (i % cellsPerRow) * sdfSize;
    const cellY = Math.floor(i / cellsPerRow) * sdfSize;
    const sourceOffset = offsets[i]!;
    // Copy RGB → RGBA into the page.
    for (let row = 0; row < sdfSize; row++) {
      const srcRowStart = sourceOffset + row * sdfSize * 3;
      const dstRowStart = ((cellY + row) * pageWidth + cellX) * 4;
      for (let col = 0; col < sdfSize; col++) {
        pageBytes[dstRowStart + col * 4 + 0] = src[srcRowStart + col * 3 + 0]!;
        pageBytes[dstRowStart + col * 4 + 1] = src[srcRowStart + col * 3 + 1]!;
        pageBytes[dstRowStart + col * 4 + 2] = src[srcRowStart + col * 3 + 2]!;
        pageBytes[dstRowStart + col * 4 + 3] = 255;
      }
    }
    // Key by the ACTUAL CHARACTER (not the numeric codepoint as a string).
    // PixiJS BitmapFont's ctor re-derives each entry's `id` via
    // `key.codePointAt(0)` (see BitmapFont.js) and BitmapText shapes input
    // text by looking up `chars[char]` per character. Keying by the numeric
    // string '72' would give `id = '7'.codePointAt(0) = 55` and BitmapText's
    // lookup for 'H' (codepoint 72) would miss → zero-width run, blank
    // paint. Matches the AssetPack static `.fnt` convention where each
    // `<char>` element's `char="H"` attribute becomes the dict key.
    chars[String.fromCodePoint(cp)] = {
      id: cp,
      page: 0,
      x: cellX,
      y: cellY,
      width: m.width,
      height: m.height,
      xOffset: m.xOffset,
      yOffset: m.yOffset,
      xAdvance: m.xAdvance,
      letter: String.fromCodePoint(cp),
    };
  }

  const source = new BufferImageSource({
    resource: pageBytes,
    width: pageWidth,
    height: pageHeight,
    format: 'rgba8unorm',
  });
  const texture = new Texture({ source } as any);

  const font = new BitmapFont({
    data: {
      pages: [{ id: 0, file: 'sdf-page-0.png' }],
      chars,
      fontSize: input.fontSize,
      lineHeight: input.lineHeight,
      baseLineOffset: input.baseLineOffset,
      fontFamily: input.fontFamily,
      distanceField: { type: 'msdf', range: input.pxRange },
    } as any,
    textures: [texture],
  } as any);

  // Re-bake support: if a BitmapFont under this key was previously installed
  // (initial bake landed, then new codepoints showed up via text edit or
  // newly-fetched subset binary triggered a re-bake), destroy the old font +
  // remove the cache entry BEFORE `Cache.set` so PixiJS's "already has key"
  // warning doesn't fire and the old GPU atlas releases promptly. The old
  // BitmapText sprites referencing the prior font will be discarded on the
  // next TextShape.buildSprites pass — which is forced by the engine
  // markDirty fired downstream from registerMsdfFont's listeners.
  const cacheKey = `${input.fontFamily}-bitmap`;
  if (Cache.has(cacheKey)) {
    const prior = Cache.get(cacheKey) as BitmapFont | undefined;
    Cache.remove(cacheKey);
    try {
      prior?.destroy();
    } catch {
      // Already destroyed (rare — defensive against re-entry).
    }
  }
  Cache.set(cacheKey, font);
  registerMsdfFont({
    family: deriveCssFamily(input.fontFamily),
    weight: deriveCssWeight(input.fontFamily),
    italic: deriveItalic(input.fontFamily),
    bitmapFontFamily: input.fontFamily,
  });
  return { font, texture };
}
