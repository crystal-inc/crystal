import {
  onFontRegistered,
  createSdfWorkerHost,
  createSdfWorkerPool,
  createSdfPrewarm,
  createSdfBitmapFontStore,
  type SdfBitmapFontStore,
  buildDynamicBitmapFont,
  clearMsdfFontEntry,
  extractAllCodepointsFromFace,
  getMsdfFontFamily,
  hasMsdfFont,
  seedStaticAtlasAtlasState,
  SDF_PXRANGE,
  MSDF_GLYPH_SIZE,
  type RegisteredFont,
  type SdfPrewarm,
  type SdfWorkerPool,
  type ExtractedGlyphsByTypeface,
} from '@repo/renderer';
import axios from 'axios';
// Vite resolves this to a content-hashed URL at build time so the worker
// fetches the msdfgen WASM via the same CDN/origin as the rest of the app.
// The bytes are then transferred to the worker via the one-shot `init-wasm`
// message — keeps the worker environment-agnostic (no `import.meta.env`
// inside the worker, just bytes-in-bytes-out).
import msdfgenWasmUrl from 'msdfgen-wasm/wasm?url';

let initialized = false;
// Singleton prewarm instance — built in initSdfPrewarmHost, consumed by
// `getSdfPrewarm()` so apps/web can pass it into `attachSdfReBakeObserver`
// at per-doc bootstrap time. Null until init.
let prewarmInstance: SdfPrewarm | null = null;
// Singleton bitmap font store — shared with the bundled-font bootstrap
// path so it can route its prior-font deferred-destroy through the same
// timer-tracking pipeline, and with future workspace-close teardown that
// needs to flush every in-flight defer.
let bitmapFontStoreInstance: SdfBitmapFontStore | null = null;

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
 * Identity probe for the currently-installed extractor. Used by per-bootstrap
 * dispose paths to check "am I still the active extractor?" before nulling
 * the module slot — without this, a loser-bootstrap teardown after a winner
 * has already overwritten the slot would yank out the winner's extractor.
 */
export function getCurrentSdfDocExtractor():
  | ((entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface>)
  | null {
  return docExtractor;
}

// Per-doc strategy slot, set by `bootstrapDocumentFonts` based on a count-
// vs-cap decision. Default `eager-all` is the safe boot-time value: when no
// doc is open, `scanUsedGlyphsFor` is never called anyway (no
// onFontRegistered → no prewarm fan-out). On the first doc open the slot is
// overwritten with the computed strategy BEFORE any per-tuple fetches fire.
interface SdfDocExtractorOptions {
  strategy: 'eager-all' | 'eager-top-n' | 'lazy-all';
  topNFamilies?: Set<string>;
}

let currentStrategyOpts: SdfDocExtractorOptions = { strategy: 'eager-all' };

export function setSdfDocStrategy(opts: SdfDocExtractorOptions): void {
  currentStrategyOpts = opts;
}

// Lazy worker pool — constructed + msdfgen-wasm fetched on FIRST generate()
// call instead of at app boot. With Inter Basic Latin paintable from the
// static atlases (`bootstrapInterFromMsdf`), apps that never type a
// non-Latin codepoint AND never load a Google Font pay zero cost for the
// worker boot path. Concurrent first-generate calls coalesce via the
// `poolPromise` memo.
let poolPromise: Promise<SdfWorkerPool> | null = null;

function ensureWorkerPool(): Promise<SdfWorkerPool> {
  if (poolPromise) return poolPromise;
  poolPromise = (async () => {
    const tStart = performance.now();
    // Worker pool size: navigator.hardwareConcurrency / 2, capped 4, floor 2.
    // Rationale: PixiJS rendering competes for main thread; atlas uploads
    // serialize on the main GL context anyway. iOS Safari clamps
    // `hardwareConcurrency: 2` regardless of physical cores (WebKit
    // behavior we can't bypass) — iPhone + iPad both get 2.
    const poolSize = Math.max(
      2,
      Math.min(4, Math.floor((navigator.hardwareConcurrency ?? 4) / 2)),
    );

    // Construct N workers, each with its own onerror/onmessageerror surface
    // for diagnostic visibility. Each owns its WebAssembly.Memory — no
    // SharedArrayBuffer (would require COOP/COEP headers that break
    // third-party font CDNs, image loaders, OAuth, embedded iframes).
    const tConstruct = performance.now();
    const workers = Array.from({ length: poolSize }, (_, i) => {
      const worker = new Worker(
        new URL('@repo/renderer/sdfWorker', import.meta.url),
        { type: 'module' },
      );
      worker.onerror = (ev) => {
        console.error('[sdfWorkerPool] worker error', {
          workerIndex: i,
          message: ev.message,
          filename: ev.filename,
          lineno: ev.lineno,
        });
      };
      worker.onmessageerror = (ev) => {
        console.error('[sdfWorkerPool] worker messageerror', {
          workerIndex: i,
          data: ev.data,
        });
      };
      return createSdfWorkerHost(worker);
    });
    const constructMs = performance.now() - tConstruct;

    const pool = createSdfWorkerPool(workers);

    // Fetch the msdfgen WASM and hand it to the workers. `pool.initWasm`
    // internally awaits each worker's `worker-ready` handshake before
    // posting, so this is safe to fire while workers are still loading;
    // the post queues behind the readiness gate. Without that gate the
    // message could race the worker's ESM module load and be silently
    // dropped (the original "msdfgen WASM not loaded" production bug).
    const tWasmFetch = performance.now();
    const wasmBytes = await axios
      .get<ArrayBuffer>(msdfgenWasmUrl, { responseType: 'arraybuffer' })
      .then((res) => res.data);
    const wasmFetchMs = performance.now() - tWasmFetch;
    const tInitWasm = performance.now();
    await pool.initWasm(wasmBytes);
    const initWasmMs = performance.now() - tInitWasm;
    console.log('[sdf-perf] workerPool.init', {
      ms: Math.round(performance.now() - tStart),
      constructMs: Math.round(constructMs),
      wasmFetchMs: Math.round(wasmFetchMs),
      initWasmMs: Math.round(initWasmMs),
      poolSize,
    });
    return pool;
  })().catch((err: unknown) => {
    // Reset memo so a later trigger can retry instead of being stuck on
    // a permanently-rejected promise.
    poolPromise = null;
    throw err;
  });
  return poolPromise;
}

// Adapter satisfying the renderer's `SdfWorkerPool` interface. Every method
// awaits `ensureWorkerPool()` and delegates. The prewarm holds this object
// in its closure; the heavy worker spin-up + WASM fetch only fire when a
// subset registers OR a non-Inter font is registered OR the re-bake
// observer finds new codepoints not covered by an existing BitmapFont.
const lazyWorkerHost: SdfWorkerPool = {
  async initWasm(bytes) {
    const pool = await ensureWorkerPool();
    return pool.initWasm(bytes);
  },
  async generate(input) {
    const pool = await ensureWorkerPool();
    return pool.generate(input);
  },
  destroy() {
    // No-op when never lazily constructed — keeps the public destroy
    // semantics idempotent even if the host is torn down before first use.
    if (!poolPromise) return;
    // Capture + null first so a subsequent `ensureWorkerPool()` call
    // constructs a fresh pool instead of resolving against the about-to-
    // be-destroyed one. Without this, a destroy-then-reuse cycle (e.g.
    // workspace close → open) would await a permanently-resolved promise
    // whose pool has already been terminated.
    const prior = poolPromise;
    poolPromise = null;
    prior.then((pool) => pool.destroy()).catch(() => { /* swallow */ });
  },
};

/**
 * Single call at app boot: register the onFontRegistered → prewarm bridge.
 * Worker pool + msdfgen-wasm fetch are DEFERRED until the first event that
 * needs them (subset arrival, Google Font registration, type-new-codepoint
 * re-bake). Apps where Inter Basic Latin satisfies every text run never
 * pay the worker-boot cost.
 */
export function initSdfPrewarmHost(): void {
  if (initialized) return;
  initialized = true;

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
    //
    // Shared-slot guard: a family's subsets register as SEPARATE store entries
    // (distinct fontHash) but contribute to ONE shared BitmapFont + MSDF
    // registry slot for `(family, weight, italic)`. The evicted entry is
    // already removed from the store by the time this fires, so if another
    // surviving entry still owns a built atlas for the same slot, clearing the
    // shared registry/Cache here would blank the glyphs that entry still
    // renders. Only clear when no sibling remains.
    onEvict: (key) => {
      if (bitmapFontStore.findAtlasStateByFamily(key.family, key.weight, key.italic)) {
        return;
      }
      clearMsdfFontEntry(key.family, key.weight, key.italic);
    },
  });
  bitmapFontStoreInstance = bitmapFontStore;

  const prewarm = createSdfPrewarm({
    workerHost: lazyWorkerHost,
    buildDynamicFont: buildDynamicBitmapFont,
    scanUsedGlyphsFor: async (entry) => {
      // Strategy gate (set by `bootstrapDocumentFonts`):
      //   eager-all   → bake every cmap codepoint per registered face
      //   eager-top-n → eager bake for families in `topNFamilies`, lazy for
      //                 the rest (memory-bounded for moderate font counts)
      //   lazy-all    → per-codepoint bake via docExtractor only (last
      //                 resort for docs with > 2*cap fonts)
      if (currentStrategyOpts.strategy === 'lazy-all') {
        if (!docExtractor) return new Map();
        return docExtractor(entry);
      }
      if (
        currentStrategyOpts.strategy === 'eager-top-n' &&
        currentStrategyOpts.topNFamilies &&
        !currentStrategyOpts.topNFamilies.has(entry.family)
      ) {
        if (!docExtractor) return new Map();
        return docExtractor(entry);
      }
      // eager-all OR (eager-top-n AND family in top-N) → eager extraction.
      // For fonts whose cmap fits under EAGER_CODEPOINT_LIMIT (Inter, Roboto,
      // Lobster etc.), this returns ALL codepoints the font advertises —
      // typing any covered char is instant after register completes. Fonts
      // above the limit (Noto Sans JP/SC/KR, Source Han Sans) fall back to
      // the doc-scan extractor (per-char lazy bake on first encounter).
      const eagerResult = extractAllCodepointsFromFace(entry.face);
      if (eagerResult.mode === 'eager' && eagerResult.codepoints) {
        // Build the per-typeface map the prewarm expects. Single entry: the
        // registered face owns its declared codepoints. `font.nominalGlyph
        // (cp)` returns `undefined` for codepoints not in the cmap (or 0
        // for the .notdef glyph slot); we filter both out so the worker
        // doesn't try to bake an unmapped/.notdef entry.
        const cpToGlyph = new Map<number, number>();
        for (const cp of eagerResult.codepoints) {
          const glyphId = entry.font.nominalGlyph(cp);
          if (glyphId !== undefined && glyphId !== 0) cpToGlyph.set(cp, glyphId);
        }
        const out = new Map<RegisteredFont, Map<number, number>>();
        if (cpToGlyph.size > 0) out.set(entry, cpToGlyph);
        return out;
      }
      // Fallback path — current docExtractor behavior (doc-used codepoints only).
      if (!docExtractor) return new Map();
      return docExtractor(entry);
    },
    sdfSize: MSDF_GLYPH_SIZE,
    pxRange: SDF_PXRANGE,
    bitmapFontStore,
  });
  prewarmInstance = prewarm;

  onFontRegistered((entry) => {
    // Skip bake when a static MSDF atlas is already registered for this
    // canonical slot. `bootstrapInterFromMsdf` lands the four Inter
    // (weight, italic) atlases under the MSDF registry BEFORE registering
    // the underlying TTF buffers with harfbuzzjs; by the time this
    // listener fires for the Inter `registerFont` calls, hasMsdfFont
    // returns true and we avoid the redundant ~2820-glyph cmap bake per
    // slot that previously held the cold-start canvas mount for 60s+.
    //
    // Subset registrations (entry.subsetTag !== undefined — e.g. the
    // latin-ext binary fetched on first Polish-codepoint encounter)
    // bypass this gate so newly-arrived subsets bake normally; the
    // static atlas doesn't cover those scripts. The sdfReBakeObserver
    // independently handles the typed-new-character path inside the
    // static-atlas coverage.
    if (entry.subsetTag === undefined && hasMsdfFont(entry.family, entry.weight, entry.italic)) {
      // Seed an atlasState into the font store so the append-path in
      // `tryAppendNewCodepoints` can extend this static atlas instead of
      // bailing → full-rebuild → clobbering the static glyphs. Without
      // this, typing one non-Latin character would replace the static
      // atlas with a worker-baked font containing only the typed cp.
      const bitmapFontFamily = getMsdfFontFamily(entry.family, entry.weight, entry.italic);
      if (bitmapFontFamily) {
        seedStaticAtlasAtlasState({
          store: bitmapFontStore,
          fontStoreKey: {
            family: entry.family,
            fontHash: entry.hash,
            weight: entry.weight,
            italic: entry.italic,
            axesKey: '',
          },
          bitmapFontFamily,
        });
      }
      return;
    }
    // Fire-and-forget — canvas mounts progressively; each completed bake
    // fires `onMsdfRegistered → engine.markDirty()` which repaints affected
    // runs on the next frame. Inter Basic Latin paints from the static
    // atlas at first frame, so there's no FOUT window worth blocking the
    // canvas mount on.
    prewarm.onFontRegistered(entry).catch((err: unknown) => {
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

/**
 * Hand the singleton bitmap-font store to callers that need to route
 * prior-font deferred-destroys through it (e.g. `registerStaticMsdfAtlas`).
 * Without this, the bootstrap path used an untracked `setTimeout` whose
 * handle outlived a torn-down store. Returns null if `initSdfPrewarmHost`
 * hasn't been called yet — callers should fall back to the default
 * untracked behavior in that case.
 */
export function getSdfBitmapFontStore(): SdfBitmapFontStore | null {
  return bitmapFontStoreInstance;
}
