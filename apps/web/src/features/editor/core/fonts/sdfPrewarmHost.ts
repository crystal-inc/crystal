import {
  onFontRegistered,
  createSdfWorkerHost,
  createSdfPrewarm,
  buildDynamicBitmapFont,
  SDF_PXRANGE,
  MSDF_GLYPH_SIZE,
  type RegisteredFont,
} from '@repo/renderer';

let initialized = false;

// Mutable per-doc extractor. Installed by `bootstrapDocumentFonts` when a
// new doc opens (via `setSdfDocExtractor(createDocSdfExtractor(scene))`).
// Until set, prewarm short-circuits to an empty map so no SDF generation
// fires — safe default for app boot before any doc is open.
//
// Returns `Map<codepoint, glyphId>` because the downstream
// `buildDynamicBitmapFont` needs BOTH halves: codepoints to key the
// BitmapFont's `chars` dict (PixiJS BitmapText shapes by codepoint), and
// glyph IDs for HarfBuzz outline extraction in the worker.
//
// Single-slot is sufficient for the single-open-doc-at-a-time UX shape
// today; the next `setSdfDocExtractor` call overwrites the previous one.
let docExtractor: ((entry: RegisteredFont) => Promise<Map<number, number>>) | null = null;

/**
 * Install the per-doc glyph extractor. Called from `bootstrapDocumentFonts`
 * when a new doc opens. The previously-installed `initSdfPrewarmHost`
 * listener consults this on every onFontRegistered fire — without an
 * extractor set, prewarm no-ops (no glyphs → no SDF gen).
 */
export function setSdfDocExtractor(
  extractor: ((entry: RegisteredFont) => Promise<Map<number, number>>) | null,
): void {
  docExtractor = extractor;
}

/**
 * Single call at app boot: spin up the SDF worker, register the
 * onFontRegistered → prewarm bridge. Future font registrations trigger
 * background SDF generation against whatever extractor is installed via
 * `setSdfDocExtractor`.
 */
export function initSdfPrewarmHost(): void {
  if (initialized) return;
  initialized = true;

  // Vite worker URL — see vite.config.ts worker bundling config.
  const worker = new Worker(new URL('@repo/renderer/sdfWorker', import.meta.url), { type: 'module' });
  const workerHost = createSdfWorkerHost(worker);

  const prewarm = createSdfPrewarm({
    workerHost,
    buildDynamicFont: buildDynamicBitmapFont,
    scanUsedGlyphsFor: async (entry) => {
      if (!docExtractor) return new Map();
      return docExtractor(entry);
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
