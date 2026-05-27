import {
  onFontRegistered,
  createSdfWorkerHost,
  createSdfPrewarm,
  createSdfBitmapFontStore,
  buildDynamicBitmapFont,
  createStaticStrokePathBridge,
  setStaticStrokePathBridge,
  clearMsdfFontEntry,
  SDF_PXRANGE,
  MSDF_GLYPH_SIZE,
  type RegisteredFont,
  type SdfPrewarm,
  type ExtractedGlyphsByTypeface,
} from '@repo/renderer';
// Vite resolves this to a content-hashed URL at build time so the worker
// fetches the msdfgen WASM via the same CDN/origin as the rest of the app.
// The bytes are then transferred to the worker via the one-shot `init-wasm`
// message — keeps the worker environment-agnostic (no `import.meta.env`
// inside the worker, just bytes-in-bytes-out).
import msdfgenWasmUrl from 'msdfgen-wasm/wasm/msdfgen.wasm?url';

let initialized = false;
// Singleton prewarm instance — built in initSdfPrewarmHost, consumed by
// `getSdfPrewarm()` so apps/web can pass it into `attachSdfReBakeObserver`
// at per-doc bootstrap time. Null until init.
let prewarmInstance: SdfPrewarm | null = null;

// Mutable per-doc extractor. Installed by `bootstrapDocumentFonts` when a
// new doc opens (via `setSdfDocExtractor(createDocSdfExtractor(scene))`).
// Until set, prewarm short-circuits to an empty map so no SDF generation
// fires — safe default for app boot before any doc is open.
//
// Returns `ExtractedGlyphsByTypeface` — `Map<RegisteredFont, Map<codepoint,
// glyphId>>` — because the downstream prewarm does one worker bake per
// covering subset typeface and merges the slices into a single BitmapFont
// per (family, weight, italic). The codepoints key the BitmapFont's
// `chars` dict (PixiJS BitmapText shapes by codepoint); the glyph IDs
// drive HarfBuzz outline extraction in the worker.
//
// Single-slot is sufficient for the single-open-doc-at-a-time UX shape
// today; the next `setSdfDocExtractor` call overwrites the previous one.
let docExtractor: ((entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface>) | null = null;

/**
 * Install the per-doc glyph extractor. Called from `bootstrapDocumentFonts`
 * when a new doc opens. The previously-installed `initSdfPrewarmHost`
 * listener consults this on every onFontRegistered fire — without an
 * extractor set, prewarm no-ops (no glyphs → no SDF gen).
 */
export function setSdfDocExtractor(
  extractor: ((entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface>) | null,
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
  // Phase 4: the worker bakes via msdfgen-wasm and needs the WASM binary
  // before its first generate request. Fetch + transfer the bytes here so
  // the worker stays environment-agnostic. Fire-and-forget — the worker's
  // first `generate` await chains through `getMsdfgenHost`, which throws
  // if init-wasm hasn't landed yet. In practice the fetch resolves long
  // before any font is registered, so the gating is harmless.
  void fetch(msdfgenWasmUrl)
    .then((res) => res.arrayBuffer())
    .then((bytes) => {
      worker.postMessage({ type: 'init-wasm', bytes }, [bytes]);
    })
    .catch((err) => {
      console.warn('[SDF prewarm] failed to load msdfgen WASM', err);
    });
  const workerHost = createSdfWorkerHost(worker);

  // Shared bitmap font store — the prewarm threads it through
  // `buildDynamicBitmapFont` so each slice's glyph paths land under the
  // matching `(fontHash, weight, italic, axesKey)` slot, AND the prewarm
  // factory registers it via `setActiveFontStore` so the stroke pipeline
  // in `TextShape.lookupGlyphPaths` can read paths back without threading
  // the store through `EngineContext` (text-specific state doesn't belong
  // on the cross-plugin context).
  const bitmapFontStore = createSdfBitmapFontStore({
    // When the LRU evicts an entry, drop the BitmapFont from PixiJS's
    // global Cache AND unregister the (family, weight, italic) slot from
    // the MSDF registry. Without this, subsequent BitmapText constructions
    // would still find the about-to-be-destroyed font in Cache and sample
    // its (soon-released) GPU pages, painting transparent. The store's
    // deferred-destroy timer still fires for the BitmapFont after this
    // callback returns — so live in-flight render passes finish gracefully.
    onEvict: (key) => clearMsdfFontEntry(key.family, key.weight, key.italic),
  });

  // Wire the static-MSDF stroke bridge against the SAME font store the
  // dynamic SDF path writes to. TextShape's `lookupGlyphPaths` reads from
  // one store regardless of provenance — the bridge populates the static
  // half on first stroke request via main-thread HarfBuzz, the dynamic
  // worker populates the rest at bake time. Without this wiring, strokes
  // on bundled Inter silently fail (the worker is never invoked for static
  // fonts, so the store stays empty for them).
  setStaticStrokePathBridge(createStaticStrokePathBridge({ store: bitmapFontStore }));

  const prewarm = createSdfPrewarm({
    workerHost,
    buildDynamicFont: buildDynamicBitmapFont,
    scanUsedGlyphsFor: async (entry) => {
      if (!docExtractor) return new Map();
      return docExtractor(entry);
    },
    sdfSize: MSDF_GLYPH_SIZE,
    pxRange: SDF_PXRANGE,
    bitmapFontStore,
  });
  prewarmInstance = prewarm;

  onFontRegistered((entry) => {
    prewarm.onFontRegistered(entry).catch((err) => {
      console.warn('[SDF prewarm] generation failed for', entry.family, err);
    });
  });
}

/**
 * Hand the singleton `SdfPrewarm` instance to callers that need to drive
 * re-bakes from a non-font-registration trigger (e.g. the per-doc text-
 * mutation observer that catches typed-new-character edits). Returns null
 * if `initSdfPrewarmHost` hasn't been called yet — caller should not
 * attach observers in that case (safe no-op).
 */
export function getSdfPrewarm(): SdfPrewarm | null {
  return prewarmInstance;
}
