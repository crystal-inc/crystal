import type { RegisteredFont } from '../canvaskit/fontRegistry';
import type { SdfWorkerHost } from './sdfWorkerHost';
import type { BuildDynamicBitmapFontInput, BuildDynamicBitmapFontResult } from './sdfFontBuilder';

export interface CreateSdfPrewarmOpts {
  workerHost: SdfWorkerHost;
  buildDynamicFont: (input: BuildDynamicBitmapFontInput) => BuildDynamicBitmapFontResult;
  scanUsedGlyphsFor: (entry: RegisteredFont) => Promise<Set<number>>;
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
      const usedGlyphs = await opts.scanUsedGlyphsFor(entry);
      if (usedGlyphs.size === 0) return;
      const glyphIds = Array.from(usedGlyphs);
      const response = await opts.workerHost.generate({
        fontBuffer: entry.buffer.slice(0),  // copy — worker will transfer
        glyphIds,
        axes: {},  // TODO Stage B Task 17 — wire actual run axes per (font, weight, italic) bucket
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
      });
      opts.buildDynamicFont({
        fontFamily: `${entry.family}-${entry.weight}-${entry.italic ? 'italic' : 'normal'}-MSDF`,
        glyphIds: response.glyphIds,
        metrics: response.metrics,
        offsets: response.offsets,
        sdfBitmaps: response.sdfBitmaps,
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
        lineHeight: 70,  // TODO derive from harfbuzz fontMetrics
        fontSize: opts.sdfSize,
        baseLineOffset: 50,
        pageWidth: 2048,
        pageHeight: 2048,
      });
    },
  };
}
