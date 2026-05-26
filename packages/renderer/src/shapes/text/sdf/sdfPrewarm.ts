import type { RegisteredFont } from '../canvaskit/fontRegistry';
import type { SdfWorkerHost } from './sdfWorkerHost';
import type {
  BakeSlice,
  BuildDynamicBitmapFontInput,
  BuildDynamicBitmapFontResult,
} from './sdfFontBuilder';
import type { SdfBitmapFontStore } from './sdfBitmapFontStore';
import { setActiveFontStore } from './activeFontStore';

/**
 * The extractor maps each covering subset typeface to the codepoints
 * (with their cmap glyph IDs) that subset should bake. Single-subset
 * families produce one entry; multi-subset families (Latin + Latin-Ext +
 * Cyrillic + …) produce one entry per registered subset typeface so the
 * BitmapFont's chars dict ends up as a union across every subset.
 *
 * Per-typeface bucketing is needed because each SDF worker call takes ONE
 * TTF buffer and shapes the passed glyph IDs against it — if we mixed
 * codepoints from different subsets into one bucket, the worker would
 * resolve foreign glyph IDs against the wrong typeface and bake garbage
 * (or zero-width tiles for `.notdef`).
 */
export type ExtractedGlyphsByTypeface = Map<RegisteredFont, Map<number, number>>;

export interface CreateSdfPrewarmOpts {
  workerHost: SdfWorkerHost;
  buildDynamicFont: (input: BuildDynamicBitmapFontInput) => BuildDynamicBitmapFontResult;
  /**
   * For the just-registered font, return the per-typeface codepoint→glyphId
   * mapping the SDF worker should bake. The codepoints are what PixiJS
   * BitmapText uses to look up glyphs at render time; glyph IDs are what
   * HarfBuzz uses internally for outline extraction. Per-typeface bucketing
   * (vs one flat Map) lets the prewarm do one worker call per registered
   * subset, then merge all resulting tiles into a single BitmapFont under
   * the tuple's canonical cache key.
   */
  scanUsedGlyphsFor: (entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface>;
  sdfSize: number;
  pxRange: number;
  /**
   * Optional store threaded into `buildDynamicFont` so the builder can
   * commit each slice's `glyphPathsSvg` alongside the BitmapFont under the
   * same `(fontHash, weight, italic, axesKey)` slot. The stroke renderer
   * reads paths back from this store without re-running the worker.
   * Omitting it preserves the legacy fill-only pipeline.
   */
  bitmapFontStore?: SdfBitmapFontStore;
}

export interface SdfPrewarm {
  onFontRegistered(entry: RegisteredFont): Promise<void>;
}

/**
 * Wires the SDF generation pipeline to fontRegistry events: when a font binary
 * lands, scan the doc for glyphs that font's runs use, queue worker SDF
 * generation per registered subset typeface, then build + install the
 * combined BitmapFont covering every doc codepoint for the slot.
 *
 * Caller wires `prewarm.onFontRegistered` to fontRegistry's `onFontRegistered`
 * listener at app boot AND to the per-doc text-mutation re-bake observer
 * (so typed-new-character edits trigger a fresh bake with the updated
 * codepoint set).
 */
export function createSdfPrewarm(opts: CreateSdfPrewarmOpts): SdfPrewarm {
  // Register the bitmap font store as the module-level active store so the
  // stroke pipeline in TextShape can look up glyph paths without us having
  // to extend `EngineContext` with a text-specific field. Production wires
  // a real store here; tests that omit it leave the active slot untouched
  // (each test that needs stroke wiring sets its own store directly).
  if (opts.bitmapFontStore) {
    setActiveFontStore(opts.bitmapFontStore);
  }
  return {
    async onFontRegistered(entry) {
      const byTypeface = await opts.scanUsedGlyphsFor(entry);
      if (byTypeface.size === 0) return;

      // One worker call per typeface — independent bakes, parallel awaits.
      // Each call gets ONLY the codepoints its TTF actually covers, so
      // glyph IDs from `shapeCodepointsToGlyphs` resolve correctly against
      // the matching `fontBuffer`. Buckets with zero codepoints are
      // pre-filtered in the extractor; we defensively skip empties here
      // too.
      const bakes = await Promise.all(
        [...byTypeface.entries()]
          .filter(([, cpToGlyph]) => cpToGlyph.size > 0)
          .map(async ([typefaceEntry, cpToGlyph]) => {
            const codepoints: number[] = [];
            const glyphIds: number[] = [];
            for (const [cp, gid] of cpToGlyph) {
              codepoints.push(cp);
              glyphIds.push(gid);
            }
            const response = await opts.workerHost.generate({
              fontBuffer: typefaceEntry.buffer.slice(0), // copy — worker will transfer
              glyphIds,
              axes: {}, // TODO wire actual run axes per (font, weight, italic) bucket
              sdfSize: opts.sdfSize,
              pxRange: opts.pxRange,
            });
            return {
              typefaceEntry,
              codepoints,
              response,
            };
          }),
      );
      if (bakes.length === 0) return;

      // Font-level metrics: every subset of one (family, weight, italic)
      // tuple comes from the same upstream OFL family, so their hhea
      // ascender/descender/lineGap should be identical. We pick from the
      // first bake; the prior architecture's assumption (one bake = one
      // font, one set of metrics) holds.
      const first = bakes[0]!;
      const slices: BakeSlice[] = bakes.map((bake) => ({
        codepoints: bake.codepoints,
        glyphIds: bake.response.glyphIds,
        metrics: bake.response.metrics,
        offsets: bake.response.offsets,
        sdfBitmaps: bake.response.sdfBitmaps,
        glyphPathsSvg: bake.response.glyphPathsSvg,
      }));

      opts.buildDynamicFont({
        fontFamily: `${entry.family}-${entry.weight}-${entry.italic ? 'italic' : 'normal'}-MSDF`,
        slices,
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
        // Font-level metrics arrive from the worker (derived from HarfBuzz's
        // hExtents — ascender/descender/lineGap). Used by PixiJS BitmapText
        // for line-to-line cadence and baseline positioning; placeholder
        // values cause text to render below the frame.
        lineHeight: first.response.fontMetrics.lineHeight,
        fontSize: first.response.fontMetrics.fontSize,
        baseLineOffset: first.response.fontMetrics.baseLineOffset,
        // Pass upem through so the builder can register it in the font
        // store. Stroke renderer reads it back via `getUpem()` to scale
        // glyph outlines correctly for fonts with non-2048 upem.
        upem: first.response.fontMetrics.upem,
        pageWidth: 2048,
        pageHeight: 2048,
        // Thread the bitmap font store + key so the builder commits each
        // slice's glyph paths alongside the BitmapFont under the same
        // (fontHash, weight, italic, axesKey) entry. Both fields land
        // atomically — eviction drops font + paths together. When the
        // store isn't supplied (legacy fill-only callers), the builder
        // simply skips the path-commit step.
        fontStore: opts.bitmapFontStore,
        fontStoreKey: opts.bitmapFontStore
          ? {
              fontHash: entry.hash,
              weight: entry.weight,
              italic: entry.italic,
              axesKey: '',
            }
          : undefined,
      });
    },
  };
}
