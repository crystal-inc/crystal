import { BitmapFont, BufferImageSource, Cache, Texture } from 'pixi.js';
import { registerMsdfFont } from '../msdf';
import type { SdfGlyphMetrics } from './workerMessages';
import {
  DESTROY_AFTER_REPLACE_MS,
  type SdfBitmapFontStore,
  type SdfFontKey,
} from './sdfBitmapFontStore';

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

/**
 * One bake slice — the per-typeface output of ONE SDF worker call. Multi-
 * subset families (e.g. Roboto's `latin` canonical plus `latin-ext` /
 * `cyrillic` subsets each registered as a distinct typeface) produce one
 * slice per subset; the builder concatenates their tiles into a single
 * BitmapFont so PixiJS BitmapText resolves every doc codepoint via the
 * same chars dict regardless of which subset's TTF the glyph came from.
 *
 * Per-glyph parallel arrays use the same shape the SDF worker returns
 * (`codepoints[i]` ↔ `glyphIds[i]` ↔ `metrics[i]` ↔ `offsets[i]` index
 * into `sdfBitmaps`). When two slices both contain the same codepoint
 * (rare — only happens if subset unicode-ranges overlap), the EARLIER
 * slice wins.
 */
export interface BakeSlice {
  codepoints: readonly number[];
  glyphIds: readonly number[];
  metrics: readonly SdfGlyphMetrics[];
  /** Byte offsets into `sdfBitmaps` for each glyph (length === glyphIds.length). */
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  /**
   * SVG path string per glyph, parallel to `glyphIds`. Empty string for
   * `.notdef` / whitespace glyphs (no outline to stroke). Threaded into
   * `fontStore.setPaths` (when supplied) keyed by `fontStoreKey` + the
   * slice's `codepoints[i]`.
   */
  glyphPathsSvg: readonly string[];
}

export interface BuildDynamicBitmapFontInput {
  /** PixiJS BitmapFont fontFamily — caller-controlled, used for BitmapText lookup. */
  fontFamily: string;
  /**
   * One or more bake slices — combined into a single BitmapFont. Multi-
   * subset families pass multiple slices (one per registered subset
   * typeface); single-subset families pass exactly one.
   */
  slices: readonly BakeSlice[];
  sdfSize: number;
  pxRange: number;
  /** Font-level metrics from the source font's head/hhea tables. */
  lineHeight: number;
  fontSize: number;
  baseLineOffset: number;
  /**
   * Font's units-per-em (Inter/Roboto = 2048, Pacifico = 1000, …). Threaded
   * into the optional `fontStore` so the stroke renderer can scale glyph
   * outlines correctly per font. Inferred from the SDF worker response.
   */
  upem: number;
  pageWidth: number;
  pageHeight: number;
  /**
   * Optional store to populate with each slice's `glyphPathsSvg` via
   * `setPaths()`. When present, every glyph's path is stored under
   * `(fontStoreKey, codepoints[i])`. Used by the stroke render path to
   * look up vector outlines without re-running the worker. Pass the same
   * store instance the caller uses for `set(key, font)` so font + paths
   * stay coupled (atomic eviction).
   */
  fontStore?: SdfBitmapFontStore;
  fontStoreKey?: SdfFontKey;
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
  const { sdfSize, pageWidth, pageHeight, slices } = input;
  if (slices.length === 0) {
    throw new Error('buildDynamicBitmapFont: at least one bake slice is required');
  }
  for (const slice of slices) {
    if (slice.codepoints.length !== slice.glyphIds.length) {
      throw new Error(
        `buildDynamicBitmapFont: slice codepoints/glyphIds length mismatch (${slice.codepoints.length} vs ${slice.glyphIds.length})`,
      );
    }
  }
  const cellsPerRow = Math.floor(pageWidth / sdfSize);
  const totalGlyphs = slices.reduce((n, s) => n + s.glyphIds.length, 0);
  if (totalGlyphs > cellsPerRow * Math.floor(pageHeight / sdfSize)) {
    throw new Error(`buildDynamicBitmapFont: ${totalGlyphs} glyphs exceed single-page capacity`);
  }

  // RGBA8 page; copy each slice's RGB tiles row by row, expanding to RGBA with alpha=255.
  const pageBytes = new Uint8Array(pageWidth * pageHeight * 4);

  // Mirrors PixiJS's `RawCharData` shape — `kerning` is required by the
  // BitmapFont ctor signature even when empty. We don't emit kerning pairs
  // from the SDF worker, so every entry gets an empty record.
  const chars: Record<string, {
    id: number; page: number; x: number; y: number;
    width: number; height: number;
    xOffset: number; yOffset: number; xAdvance: number; letter: string;
    kerning: Record<string, number>;
  }> = {};

  // Walking index across ALL slices — assigns each glyph (regardless of
  // source subset) to a unique cell on the shared page so PixiJS's BitmapText
  // can sample from one texture.
  let cellIndex = 0;
  for (const slice of slices) {
    // PERF: hoist the typed-array view on `sdfBitmaps` out of the inner
    // per-pixel loop. One view per slice is sufficient — the underlying
    // ArrayBuffer is the same across the inner loops.
    const src = new Uint8Array(slice.sdfBitmaps);
    for (let i = 0; i < slice.glyphIds.length; i++) {
      const cp = slice.codepoints[i]!;
      // Earlier slice wins on overlap — skip if a previous slice already
      // assigned a cell for this codepoint. Rare in practice (subset
      // unicode-ranges are usually disjoint by design).
      const key = String.fromCodePoint(cp);
      if (key in chars) continue;
      const m = slice.metrics[i]!;
      const cellX = (cellIndex % cellsPerRow) * sdfSize;
      const cellY = Math.floor(cellIndex / cellsPerRow) * sdfSize;
      const sourceOffset = slice.offsets[i]!;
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
      chars[key] = {
        id: cp,
        page: 0,
        x: cellX,
        y: cellY,
        width: m.width,
        height: m.height,
        xOffset: m.xOffset,
        yOffset: m.yOffset,
        xAdvance: m.xAdvance,
        letter: key,
        kerning: {},
      };
      cellIndex++;
    }
  }

  const source = new BufferImageSource({
    resource: pageBytes,
    width: pageWidth,
    height: pageHeight,
    format: 'rgba8unorm',
  });
  const texture = new Texture({ source });

  const font = new BitmapFont({
    data: {
      pages: [{ id: 0, file: 'sdf-page-0.png' }],
      chars,
      fontSize: input.fontSize,
      lineHeight: input.lineHeight,
      baseLineOffset: input.baseLineOffset,
      fontFamily: input.fontFamily,
      distanceField: { type: 'msdf', range: input.pxRange },
    },
    textures: [texture],
  });

  // Re-bake support: when a new codepoint shows up or a lazy subset lands,
  // the worker bakes a fresh font and we install it under the SAME cache
  // key. The OLD font is replaced atomically in PixiJS's Cache, but live
  // BitmapText sprites still reference it for one or two frames (until
  // TextShape's onMsdfRegistered → dirty → recompute swaps them). Calling
  // `destroy()` immediately would yank the old font's page textures out
  // from under those sprites, painting them transparent for a frame.
  //
  // Defer: schedule the old font's destroy after a short window
  // (`DESTROY_AFTER_REPLACE_MS`), long enough for every TextShape that
  // was using it to have run its recompute via the registry listener. By
  // the time the timer fires, no live sprite references the old font and
  // the destroy releases the 16MB GPU atlas. Without this, every re-bake
  // leaked one atlas page until tab close.
  const cacheKey = `${input.fontFamily}-bitmap`;
  const oldFont = Cache.has(cacheKey) ? (Cache.get(cacheKey) as BitmapFont | undefined) : undefined;
  if (oldFont) {
    Cache.remove(cacheKey);
  }
  Cache.set(cacheKey, font);
  if (oldFont && oldFont !== font) {
    setTimeout(() => {
      try {
        oldFont.destroy();
      } catch {
        // Already destroyed by another path (sdfBitmapFontStore.set's
        // deferred destroy fires on the same font when the store is
        // wired; whichever timer lands first wins, the loser swallows).
      }
    }, DESTROY_AFTER_REPLACE_MS);
  }
  registerMsdfFont({
    family: deriveCssFamily(input.fontFamily),
    weight: deriveCssWeight(input.fontFamily),
    italic: deriveItalic(input.fontFamily),
    bitmapFontFamily: input.fontFamily,
    // Dynamic = worker-baked from a TTF; signals the extractor that this
    // tuple CAN re-bake when a new subset (latin-ext, cyrillic, …)
    // registers, so the BitmapFont's chars dict extends to cover the
    // newly-arrived codepoints instead of leaving them as `.notdef`.
    source: 'dynamic',
  });

  // Populate the font store's glyph-path map alongside the BitmapFont so
  // the stroke renderer can look up vector outlines without re-running the
  // worker. Paths are stored separately from the atlas because the stroke
  // path is on a different render route (PIXI.Graphics) than the fill
  // path (BitmapText) — sharing the same store key keeps font + paths
  // evicting atomically.
  if (input.fontStore && input.fontStoreKey) {
    const pathMap = new Map<number, string>();
    for (const slice of input.slices) {
      for (let i = 0; i < slice.codepoints.length; i++) {
        const cp = slice.codepoints[i]!;
        const svg = slice.glyphPathsSvg[i] ?? '';
        // Skip empty paths (whitespace / .notdef) — stroking them is a no-op.
        if (svg.length === 0) continue;
        // Earlier slice wins on overlap, matching the chars dict policy in
        // the page-pack loop above.
        if (!pathMap.has(cp)) pathMap.set(cp, svg);
      }
    }
    // Commit upem with the paths so the stroke renderer can scale glyph
    // outlines correctly per font. Otherwise non-2048 fonts (Pacifico,
    // CFF-based fonts) render strokes at the wrong physical size.
    input.fontStore.setPaths(input.fontStoreKey, pathMap, input.upem);
    // Also commit upem alongside the font itself so a getUpem() call right
    // after a dynamic bake works whether the caller hits the font slot or
    // the paths slot first.
    const existing = input.fontStore.get(input.fontStoreKey);
    if (existing) input.fontStore.set(input.fontStoreKey, existing, input.upem);
  }

  return { font, texture };
}
