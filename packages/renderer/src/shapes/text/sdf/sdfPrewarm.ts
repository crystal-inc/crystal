import type { RegisteredFont } from '../canvaskit/fontRegistry';
import type { SdfWorkerHost } from './sdfWorkerHost';
import type { BuildDynamicBitmapFontInput, BuildDynamicBitmapFontResult } from './sdfFontBuilder';

export interface CreateSdfPrewarmOpts {
  workerHost: SdfWorkerHost;
  buildDynamicFont: (input: BuildDynamicBitmapFontInput) => BuildDynamicBitmapFontResult;
  /**
   * For the just-registered font, return the codepoint→glyphId mapping the
   * SDF worker should bake. The codepoints are what PixiJS BitmapText uses
   * to look up glyphs at render time; glyph IDs are what HarfBuzz uses
   * internally for outline extraction. Both are kept so the resulting
   * BitmapFont's `chars` dict can be keyed by codepoint AND its SDF tiles
   * align 1:1 with the worker's glyph-id-indexed output.
   */
  scanUsedGlyphsFor: (entry: RegisteredFont) => Promise<Map<number, number>>;
  sdfSize: number;
  pxRange: number;
}

export interface SdfPrewarm {
  onFontRegistered(entry: RegisteredFont): Promise<void>;
}

/**
 * Wires the SDF generation pipeline to fontRegistry events: when a font binary
 * lands, scan the doc for glyphs that font's runs use, queue worker SDF
 * generation, then build + install the resulting BitmapFont.
 *
 * Caller wires `prewarm.onFontRegistered` to fontRegistry's `onFontRegistered`
 * listener at app boot.
 */
export function createSdfPrewarm(opts: CreateSdfPrewarmOpts): SdfPrewarm {
  return {
    async onFontRegistered(entry) {
      const cpToGlyph = await opts.scanUsedGlyphsFor(entry);
      if (cpToGlyph.size === 0) return;
      // Preserve parallel order so the BitmapFont chars dict (keyed by
      // codepoint) and the SDF tile/metrics arrays (keyed by glyph id
      // position) align 1:1 by index.
      const codepoints: number[] = [];
      const glyphIds: number[] = [];
      for (const [cp, gid] of cpToGlyph) {
        codepoints.push(cp);
        glyphIds.push(gid);
      }
      const response = await opts.workerHost.generate({
        fontBuffer: entry.buffer.slice(0), // copy — worker will transfer
        glyphIds,
        axes: {}, // TODO wire actual run axes per (font, weight, italic) bucket
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
      });
      opts.buildDynamicFont({
        fontFamily: `${entry.family}-${entry.weight}-${entry.italic ? 'italic' : 'normal'}-MSDF`,
        codepoints,
        glyphIds: response.glyphIds,
        metrics: response.metrics,
        offsets: response.offsets,
        sdfBitmaps: response.sdfBitmaps,
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
        // Font-level metrics arrive from the worker (derived from HarfBuzz's
        // hExtents — ascender/descender/lineGap). Used by PixiJS BitmapText
        // for line-to-line cadence and baseline positioning; placeholder
        // values cause text to render below the frame.
        lineHeight: response.fontMetrics.lineHeight,
        fontSize: response.fontMetrics.fontSize,
        baseLineOffset: response.fontMetrics.baseLineOffset,
        pageWidth: 2048,
        pageHeight: 2048,
      });
    },
  };
}
