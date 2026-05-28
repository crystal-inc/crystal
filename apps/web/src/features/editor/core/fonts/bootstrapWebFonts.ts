import {
  loadHarfBuzz,
  createFontLoader,
  createDocSdfExtractor,
  loadCachedFonts,
  touchFont,
  attachSdfReBakeObserver,
  attachSubsetLoadObserver,
  attachFontLoadObserver,
  registerFont,
  setCurrentDocFontCount,
  calculateActiveFontCap,
  type CachedFontEntry,
  type FontLoader,
  type FontManifest,
} from '@repo/renderer';
import { scanDocFonts, type UsedFont } from '@repo/engine/nodes';
import type { WorkspacePage } from '@repo/workspace';
import { FONT_LIST } from './fontList';
import { buildFontManifest } from './fontManifest';
import { BUILTIN_CJK_FALLBACK_MANIFEST } from './cjkFallbackManifest';
import { bootstrapInterFromMsdf } from './bootstrapInterFromMsdf';
import {
  initSdfPrewarmHost,
  setSdfDocExtractor,
  setSdfDocStrategy,
  getSdfPrewarm,
  getCurrentSdfDocExtractor,
} from './sdfPrewarmHost';

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch + register the bundled font binaries.
 *
 * Idempotent while pending — concurrent callers share the same in-flight
 * promise so the binaries are fetched and registered exactly once per
 * attempt. On failure the memo is reset (see catch block) so a later call
 * can retry from a clean state rather than re-handing-out a permanently
 * rejected promise. Must resolve before any text node tries to paint; the
 * engine's first `TextShape.recompute()` calls `getNearestRegistered(...)`
 * which RETURNS NULL when the registry has no entry — the run renders
 * blank, and the SDF prewarm marks the engine dirty once the bake lands.
 *
 * With variable fonts, one TTF per slant covers the full weight range. The
 * rasterizer instantiates the requested weight via `Font.setVariations({
 * wght })`, and the atlas keys distinct weights into distinct tiles so 400
 * and 700 produce visually distinct glyphs from the same source TTF.
 *
 * The first thing we do is kick off `loadHarfBuzz()` so the harfbuzzjs
 * module init runs in parallel with the font fetches. Without this kick,
 * harfbuzzjs only initialises inside the first `registerFont` (which awaits
 * `loadHarfBuzz` internally) AFTER the first font arrives — serializing
 * the two steps on workspace open.
 *
 * Inter is bootstrapped through `bootstrapInterFromMsdf` — Basic Latin
 * (0x20-0x7E) is paintable on first frame from pre-baked static MSDF
 * atlases shipped at `public/fonts/inter-msdf/`. Other scripts
 * (latin-ext / cyrillic / greek / vietnamese) still flow through the
 * existing `subsetLoadObserver` → fontLoader → `onFontRegistered` →
 * SDF prewarm bake pipeline the first time a covered codepoint appears
 * in the doc.
 *
 * Net effect: the cold-cache boot drops from 60s+ (eager runtime bake of
 * all four Inter (weight, italic) cmaps × ~2820 codepoints each) to
 * ~1-2s (four atlas fetches in parallel + harfbuzzjs registration). The
 * canvas mounts as soon as both phases land.
 */
export function bootstrapBundledFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    // Kick off harfbuzzjs init in parallel with the font fetches.
    // `loadHarfBuzz` is idempotent — the `registerFont` calls below share
    // this same in-flight promise instead of starting a fresh init.
    const hbPromise = loadHarfBuzz();
    // Spin up SDF prewarm. The per-doc glyph extractor is installed
    // separately by `createDocObserverHandle` (via `setSdfDocExtractor`)
    // so the host can be initialised before any doc has opened — the
    // prewarm bridge no-ops until an extractor lands.
    initSdfPrewarmHost();
    try {
      // Register Inter (all 4 weight/italic slots) from static MSDF
      // atlases + bundled TTFs. The MSDF entries are placed under the
      // canonical Cache + registry keys BEFORE harfbuzzjs registration
      // fires onFontRegistered, so the SDF prewarm listener observes
      // `hasMsdfFont === true` for each slot and skips re-baking the
      // cmap at boot.
      await bootstrapInterFromMsdf();
      // Belt-and-braces: ensure harfbuzzjs is fully ready before we
      // resolve. `registerFont` already awaits it internally, but if a
      // future caller observes `bootstrapped` resolution to gate
      // HB-dependent work, this guarantees the WASM is live.
      await hbPromise;
    } catch (err) {
      // Reset so a subsequent call can retry — without this, a transient
      // network failure permanently breaks text rendering until reload.
      // Re-throw so callers observing the promise see the failure.
      bootstrapped = null;
      console.error('[bootstrapBundledFonts] bundled font registration failed:', err);
      throw err;
    }
  })();
  return bootstrapped;
}

// ---------- lazy loader singleton + document pre-scan ----------

let sharedLoader: FontLoader | null = null;

/**
 * Lazily-constructed singleton font loader. Apps that wire their own
 * manifest source (paid catalog, brand-internal mirror, on-prem subset)
 * can swap it by calling `setSharedFontLoader(loader)` before any call to
 * `loadDocumentFonts` — until then this defaults to a manifest built
 * from `FONT_LIST` (the designer-visible picker catalog) routed through
 * the Google Fonts CSS2 API via `urlType: 'css-then-binary'`.
 *
 * That default is what makes FontPicker hover-preload actually work:
 * `ensureFontLoaded` is a no-op for families absent from the manifest,
 * so the picker's 50+ Google Fonts would otherwise silently fall back to
 * bundled Inter on canvas. With this default, hovering Montserrat in the
 * picker fires a CSS-then-binary fetch and the SDF worker has the typeface
 * ready by the time the user clicks.
 */
export function getSharedFontLoader(): FontLoader {
  if (!sharedLoader) {
    sharedLoader = createFontLoader({ manifest: buildFontManifest(FONT_LIST) });
    // Install the CJK fallback manifest so Japanese / Simplified Chinese /
    // Korean codepoints typed into any non-CJK font (Inter, Roboto, …)
    // route through Noto Sans JP / SC / KR via the system-fallback chain.
    // No-op cost when the user never types CJK — the lazy fetch only
    // fires on a codepoint encounter.
    sharedLoader.setFallbackManifest(BUILTIN_CJK_FALLBACK_MANIFEST);
  }
  return sharedLoader;
}

/**
 * Replace the default loader before workspace boot — apps that bind a
 * real font catalog do so here rather than mutating module-level state
 * from afar.
 */
export function setSharedFontLoader(loader: FontLoader): void {
  sharedLoader?.destroy();
  sharedLoader = loader;
}

/** Build a loader against a custom manifest (e.g. a brand-private mirror or on-prem catalog). */
export function makeFontLoader(manifest: FontManifest): FontLoader {
  return createFontLoader({ manifest });
}

/**
 * Pre-warm every (family, weight, italic) tuple referenced by the open
 * document's text nodes. Called after the workspace doc loads and BEFORE
 * the engine starts rendering text — every fetch fires in parallel, then
 * resolves whenever the slowest one lands.
 *
 * Bundled families (Inter) skip through the loader as a no-op when they're
 * absent from the manifest. Families in the manifest but already loaded
 * resolve immediately via the loader's internal state tracking.
 *
 * Failures inside one family's fetch don't block the others — the bootstrap
 * resolves with `{ failed: UsedFont[] }` so the caller can surface UI /
 * telemetry without rolling back the whole open.
 */
export interface DocumentFontBootstrapResult {
  scanned: readonly UsedFont[];
  failed: readonly UsedFont[];
}

/**
 * Per-bootstrap handle owning the three per-doc observers (SDF re-bake,
 * subset load, font load) plus the SDF doc extractor slot.
 *
 * Replaces a previous module-level singleton design that broke under
 * StrictMode-concurrent bootstraps: the loser's teardown could detach the
 * winner's observers because both shared one set of module slots. Here each
 * call to `createDocObserverHandle` gets its own captured unsubs; dispose
 * only tears down THIS handle's state. The module-level SDF doc extractor
 * is still shared (only one can be active at a time), but dispose only
 * nulls it when identity matches — concurrent bootstraps no longer step on
 * each other.
 */
export interface DocObserverHandle {
  /**
   * Re-point this handle at a new scene (page switch). Detaches the prior
   * observers attached by THIS handle and installs fresh ones, plus
   * re-installs the SDF doc extractor so prewarm fans glyphs against the
   * new scene's text nodes.
   */
  rewireForScene(scene: WorkspacePage['sceneGraph']): void;
  /**
   * True when THIS handle's extractor is still the active one (identity check
   * via `getCurrentSdfDocExtractor()`). A loser bootstrap whose extractor was
   * overwritten by the winner reads false here. Same identity mechanism the
   * dispose path uses — lets the fire-and-forget `loadDocumentFonts` gate its
   * shared strategy + font-count writes on "am I still the current owner?"
   * so a loser that resolves AFTER the winner can't trample those slots.
   */
  isCurrent(): boolean;
  /**
   * Detach this handle's observers. Idempotent — second call is a no-op.
   * Only resets the shared SDF doc extractor + doc font count when this
   * handle is still the current owner (identity check via
   * `getCurrentSdfDocExtractor()`), so a loser bootstrap's dispose can't
   * clobber the winner's state.
   */
  dispose(): void;
}

let handleCounter = 0;

export function createDocObserverHandle(
  initialScene: WorkspacePage['sceneGraph'],
  loader: FontLoader = getSharedFontLoader(),
): DocObserverHandle {
  const handleId = ++handleCounter;
  initSdfPrewarmHost();

  let reBakeUnsub: (() => void) | null = null;
  let subsetUnsub: (() => void) | null = null;
  let fontLoadUnsub: (() => void) | null = null;
  // Tracks the extractor THIS handle installed — the identity probe in
  // dispose compares against `getCurrentSdfDocExtractor()` to avoid yanking
  // a sibling bootstrap's extractor when this handle ran loser in a race.
  let myExtractor: ReturnType<typeof createDocSdfExtractor> | null = null;
  let disposed = false;

  function attach(scene: WorkspacePage['sceneGraph']): void {
    if (disposed) return;
    const sceneTag = (scene as unknown as { __debugTag?: string }).__debugTag ?? 'unknown';
    console.log(`[sdf-debug] docObs.attach handleId=${handleId} sceneTag=${sceneTag} prevReBake=${reBakeUnsub !== null} prevSubset=${subsetUnsub !== null} prevFontLoad=${fontLoadUnsub !== null}`);
    if (sceneTag === 'unknown') {
      (scene as unknown as { __debugTag?: string }).__debugTag = `scene-h${handleId}`;
    }

    // Detach prior subscriptions registered by THIS handle (page switch
    // within the same workspace). New handles never see leftovers because
    // their local closure starts empty.
    reBakeUnsub?.();
    reBakeUnsub = null;
    subsetUnsub?.();
    subsetUnsub = null;
    fontLoadUnsub?.();
    fontLoadUnsub = null;

    const extractor = createDocSdfExtractor(scene);
    myExtractor = extractor;
    setSdfDocExtractor(extractor);

    const prewarm = getSdfPrewarm();
    console.log(`[sdf-debug] docObs.prewarmStatus handleId=${handleId} hasPrewarm=${prewarm !== null}`);
    if (prewarm) {
      reBakeUnsub = attachSdfReBakeObserver({ scene, prewarm });
      console.log(`[sdf-debug] docObs.reBakeAttached handleId=${handleId}`);
    } else {
      console.log(`[sdf-debug] docObs.reBakeSKIPPED handleId=${handleId} (prewarm=null)`);
    }
    subsetUnsub = attachSubsetLoadObserver({ scene, loader });
    fontLoadUnsub = attachFontLoadObserver({ scene, loader });
    console.log(`[sdf-debug] docObs.done handleId=${handleId} reBakeAttached=${reBakeUnsub !== null}`);
  }

  attach(initialScene);

  return {
    rewireForScene: attach,
    isCurrent() {
      return myExtractor !== null && getCurrentSdfDocExtractor() === myExtractor;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      console.log(`[sdf-debug] docObs.dispose handleId=${handleId} hadReBake=${reBakeUnsub !== null} hadSubset=${subsetUnsub !== null} hadFontLoad=${fontLoadUnsub !== null}`);
      reBakeUnsub?.();
      reBakeUnsub = null;
      subsetUnsub?.();
      subsetUnsub = null;
      fontLoadUnsub?.();
      fontLoadUnsub = null;
      // Identity check — only reset shared module state when THIS handle's
      // extractor is still the active one. A concurrent bootstrap that won
      // the StrictMode race has already overwritten the slot; clearing it
      // here would yank the winner's plumbing out from under it.
      if (myExtractor !== null && getCurrentSdfDocExtractor() === myExtractor) {
        setSdfDocExtractor(null);
        setCurrentDocFontCount(0);
      }
      myExtractor = null;
    },
  };
}

/**
 * Document pre-scan: scan the doc for every (family, weight, italic) tuple
 * referenced by text nodes, then fan out parallel warm-cache reads + loader
 * fetches for each. Caller should also have called
 * `createDocObserverHandle(scene)` so subsequent dynamic font registers
 * + text mutations re-trigger SDF bakes — `loadDocumentFonts` only does the
 * one-shot warm-up.
 *
 * `handle` is THIS bootstrap's `DocObserverHandle`. It gates the shared
 * `setCurrentDocFontCount` + `setSdfDocStrategy` writes: under a StrictMode
 * double-mount the loser's fire-and-forget call can resolve AFTER the winner
 * has published its own strategy/font-count, so we bail BEFORE touching
 * either slot once `handle.isCurrent()` reads false. Same identity mechanism
 * the handle's dispose uses for the extractor — no parallel guard. When no
 * handle is passed (standalone tests, custom callers) the writes always run.
 */
export async function loadDocumentFonts(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
  handle?: DocObserverHandle,
): Promise<DocumentFontBootstrapResult> {
  const scanned = scanDocFonts(page.sceneGraph);

  // Strategy gating: decide how `scanUsedGlyphsFor` should behave for the
  // bakes about to fire. Three regimes based on doc font count vs the
  // device-memory-derived cap:
  //   count ≤ cap        → eager-all (every font cmap eagerly baked)
  //   cap < count ≤ 2×   → eager-top-n (cap fonts eager, rest lazy)
  //   count > 2×cap      → lazy-all (per-codepoint, ~50ms typing latency)
  // Must be set BEFORE the per-tuple fan-out below — `ensureFontLoaded`
  // triggers `onFontRegistered` → `scanUsedGlyphsFor`, which reads this slot.
  const cap = calculateActiveFontCap();
  const fontCount = new Set(
    scanned.map((f) => `${f.family}|${f.weight}|${f.italic}`),
  ).size;
  let strategy: 'eager-all' | 'eager-top-n' | 'lazy-all';
  if (fontCount <= cap) {
    strategy = 'eager-all';
  } else if (fontCount <= cap * 2) {
    strategy = 'eager-top-n';
  } else {
    strategy = 'lazy-all';
    console.warn(
      `[loadDocumentFonts] doc has ${fontCount} fonts (cap ${cap}). ` +
        `Falling back to lazy bake — typing in new font will have ~50ms latency.`,
    );
  }
  const topNFamilies =
    strategy === 'eager-top-n'
      ? new Set(rankFontsByGlyphCount(scanned).slice(0, cap).map((f) => f.family))
      : undefined;

  // Ownership gate for the two shared module writes below. A StrictMode loser
  // bootstrap whose extractor the winner already overwrote reads `isCurrent()
  // === false` and bails here — it never tramples the winner's font-count or
  // strategy. The winner (and any standalone caller without a handle) writes.
  if (handle === undefined || handle.isCurrent()) {
    // Tell the harfbuzzjs fontRegistry how many distinct fonts the doc
    // references so its dynamic LRU cap grows to fit. Without this, a doc
    // referencing more fonts than the device-memory-derived baseline would
    // see its own fonts evicted by the parallel `registerFont` fan-out
    // below — tofu / fallback rendering until each evicted font reloads on
    // demand. MUST happen BEFORE the fan-out so the first eviction check
    // already sees the inflated cap.
    setCurrentDocFontCount(fontCount);
    setSdfDocStrategy({ strategy, topNFamilies });
  } else {
    console.log('[sdf-debug] loadDocumentFonts.skipSharedWrites (loser bootstrap, not current owner)');
  }

  if (scanned.length === 0) return { scanned, failed: [] };

  // Hybrid lazy load: pull every font the IndexedDB cache already has
  // (across BOTH stores) and eagerly register the ones the open doc
  // references. Non-doc cached fonts wait for the picker to ask for them.
  // The big win: a session that re-opens an existing doc with non-bundled
  // fonts hits zero fontsource CDN fetches for the doc-scanned tuples.
  const cached = await loadCachedFonts();
  const cachedByTuple = new Map<string, CachedFontEntry>();
  // Two-pass deterministic preference, independent of IDB enumeration order:
  //   pass 1 — accept ONLY canonical multi-subset entries (`subsetTag === 'latin'`).
  //   pass 2 — fill in legacy single-binary entries (`subsetTag === undefined`)
  //            for tuples not already covered by pass 1.
  // The previous one-pass loop with `Map.set` was last-write-wins, so on a
  // tuple that had BOTH a 'latin' AND a legacy undefined entry the result
  // depended on IDB's `getAll()` ordering. With the two-pass approach,
  // 'latin' always wins when present — single source of truth for the
  // warm-cache canonical pick.
  // Non-canonical subset entries (`'cyrillic'`, `'greek-ext'`, …) are NOT
  // eligible here — they get handled by the deferred-subset lazy loader
  // when a covered codepoint actually appears.
  for (const entry of cached) {
    if (entry.subsetTag !== 'latin') continue;
    cachedByTuple.set(tupleKey(entry.family, entry.weight, entry.italic), entry);
  }
  for (const entry of cached) {
    if (entry.subsetTag !== undefined) continue;
    const k = tupleKey(entry.family, entry.weight, entry.italic);
    if (cachedByTuple.has(k)) continue;
    cachedByTuple.set(k, entry);
  }

  const failed: UsedFont[] = [];
  await Promise.all(
    scanned.map(async (font) => {
      const hit = cachedByTuple.get(tupleKey(font.family, font.weight, font.italic));
      if (hit) {
        // Cache hit: register the cached TTF directly and bump LRU
        // position. Skips both the manifest CSS fetch and the binary
        // fetch entirely. Failures here drop through to the network path
        // below — a corrupt cached binary shouldn't black-hole the font.
        try {
          // Preserve persisted axes when available (variable font with
          // explicit `wght` stamp); otherwise default to `{ wght: weight }`.
          // Static single-weight binaries don't carry axes — the hint is
          // ignored when the binary lacks a wght axis, and used to pin the
          // right weight when it has one.
          const axes = hit.axes ?? { wght: font.weight };
          await registerFont(font.family, hit.ttf, {
            weight: font.weight,
            italic: font.italic,
            axes,
          });
          touchFont(font.family, font.weight, font.italic, hit.source, hit.subsetTag);
          return;
        } catch (err) {
          console.warn(
            `[loadDocumentFonts] cached binary for ${font.family} ${font.weight}${font.italic ? ' italic' : ''} failed to register — refetching`,
            err,
          );
          // Fall through to the loader path below.
        }
      }
      try {
        await loader.ensureFontLoaded(font.family, font.weight, font.italic);
      } catch (err) {
        failed.push(font);
        console.warn(
          `[loadDocumentFonts] failed to load ${font.family} ${font.weight}${font.italic ? ' italic' : ''}`,
          err,
        );
      }
    }),
  );
  return { scanned, failed };
}

function tupleKey(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

function rankFontsByGlyphCount(fonts: readonly UsedFont[]): readonly UsedFont[] {
  // v1: scan order — top fonts in scan order also typically have the most
  // text in the doc. Frequency-weighted ranking is a refinement that doesn't
  // change correctness; punted to a separate spec.
  return fonts;
}
