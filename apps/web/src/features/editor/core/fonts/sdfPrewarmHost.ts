import {
  onFontRegistered,
  createSdfWorkerHost,
  createSdfPrewarm,
  buildDynamicBitmapFont,
  SDF_PXRANGE,
  MSDF_GLYPH_SIZE,
} from '@repo/renderer';

let initialized = false;

/**
 * Single call at app boot: spin up the SDF worker, register the
 * onFontRegistered → prewarm bridge. Future font registrations trigger
 * background SDF generation. The doc's used-glyph set is collected via the
 * existing scanDocFonts integration (extended in a follow-up to per-glyph).
 */
export function initSdfPrewarmHost(
  getUsedGlyphsFor: (family: string, weight: number, italic: boolean) => Promise<Set<number>>,
): void {
  if (initialized) return;
  initialized = true;

  // Vite worker URL — see vite.config.ts worker bundling config.
  const worker = new Worker(new URL('@repo/renderer/sdfWorker', import.meta.url), { type: 'module' });
  const workerHost = createSdfWorkerHost(worker);

  const prewarm = createSdfPrewarm({
    workerHost,
    buildDynamicFont: buildDynamicBitmapFont,
    scanUsedGlyphsFor: async (entry) => {
      return getUsedGlyphsFor(entry.family, entry.weight, entry.italic);
    },
    sdfSize: MSDF_GLYPH_SIZE,
    pxRange: SDF_PXRANGE,
  });

  onFontRegistered((entry) => {
    prewarm.onFontRegistered(entry).catch((err) => {
      console.warn('[SDF prewarm] generation failed for', entry.family, err);
    });
  });
}
