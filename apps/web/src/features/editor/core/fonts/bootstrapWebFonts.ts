import {
  loadHarfBuzz,
  createFontLoader,
  createDocSdfExtractor,
  scanDocFonts,
  loadCachedFonts,
  touchFont,
  attachSdfReBakeObserver,
  attachSubsetLoadObserver,
  attachFontLoadObserver,
  registerFont,
  calculateActiveFontCap,
  type CachedFontEntry,
  type FontLoader,
  type FontManifest,
  type UsedFont,
} from '@repo/renderer';
import type { WorkspacePage } from '@repo/workspace';
import { FONT_LIST } from './fontList';
import { buildFontManifest } from './fontManifest';
import { BUILTIN_CJK_FALLBACK_MANIFEST } from './cjkFallbackManifest';
import { bootstrapInterFromTtf } from './bootstrapInterFromTtf';
import {
  initSdfPrewarmHost,
  setSdfDocExtractor,
  setSdfDocStrategy,
  getSdfPrewarm,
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
 * Inter is bootstrapped through `bootstrapInterFromTtf` — a single
 * unified pipeline (same as every other dynamic font). Every font is baked
 * at runtime by the SDF worker through `msdfgen-wasm`, and the existing
 * `sdfPrewarm` / `sdfReBakeObserver` flow picks up Inter on
 * `onFontRegistered` just like Roboto, Montserrat, etc.
 *
 * Progressive-load (post-eager-subset-bake): the returned Promise resolves
 * as soon as Inter is REGISTERED with harfbuzzjs — NOT after every glyph
 * bake completes. With eager subset extraction each Inter (weight, italic)
 * slot dispatches ~2800 glyph bakes; waiting for the full backlog held the
 * cold-cache user on "Loading..." for tens of seconds. The canvas mounts
 * immediately and `onMsdfRegistered → engine.markDirty()` repaints each
 * text run the moment its slot's bake lands.
 */
export function bootstrapBundledFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    // Kick off harfbuzzjs init in parallel with the font fetches.
    // `loadHarfBuzz` is idempotent — the `registerFont` calls below share
    // this same in-flight promise instead of starting a fresh init.
    const hbPromise = loadHarfBuzz();
    // Spin up SDF prewarm. The per-doc glyph extractor is installed
    // separately by `bootstrapDocumentFonts` (via `setSdfDocExtractor`) so
    // the host can be initialised before any doc has opened — the prewarm
    // bridge no-ops until an extractor lands.
    initSdfPrewarmHost();
    try {
      // Register Inter (all 4 weight/italic slots) from bundled TTFs.
      // This fires `onFontRegistered` for each slot, which kicks the SDF
      // prewarm bake pipeline — identical flow to every other dynamic
      // font registration.
      await bootstrapInterFromTtf();
      // Belt-and-braces: ensure harfbuzzjs is fully ready before we
      // resolve. `registerFont` already awaits it internally, but if a
      // future caller observes `bootstrapped` resolution to gate
      // HB-dependent work, this guarantees the WASM is live.
      await hbPromise;
      // Progressive-load: do NOT await `whenSdfIdle()`. With the eager-
      // subset bake each Inter (weight, italic) slot dispatches ~2800
      // glyph bakes — blocking the canvas mount on the full backlog kept
      // the user on "Loading..." for tens of seconds on cold cache. The
      // canvas mounts as soon as harfbuzzjs is ready; `onMsdfRegistered →
      // engine.markDirty()` repaints each text run the moment its slot's
      // bake lands. Brief invisible-text window for any pre-existing text
      // node, but new docs are empty so the user sees nothing missing.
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
 * `bootstrapDocumentFonts` — until then this defaults to a manifest built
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

// Per-doc tear-down for the SDF re-bake observer + subset-load observer +
// font-load observer. Each `bootstrapDocumentFonts` call detaches prior
// subscriptions (if any) before attaching fresh ones, so page switches
// don't accumulate listeners against stale SceneGraphs.
let activeReBakeUnsub: (() => void) | null = null;
let activeSubsetLoadUnsub: (() => void) | null = null;
let activeFontLoadUnsub: (() => void) | null = null;

export async function bootstrapDocumentFonts(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
): Promise<DocumentFontBootstrapResult> {
  // Defensive: `bootstrapBundledFonts` is the only caller of
  // `initSdfPrewarmHost`, and it runs from CanvasRoot mount. Workspace
  // bootstrap (which invokes `bootstrapDocumentFonts`) can fire BEFORE
  // CanvasRoot mounts — in which case `getSdfPrewarm()` returns null and
  // the re-bake observer below silently no-ops, leaving the typed-new-
  // character gap open. Calling init here guarantees the prewarm singleton
  // exists no matter which path mounts first. `initSdfPrewarmHost` is
  // idempotent, so the CanvasRoot mount path stays a safe no-op.
  initSdfPrewarmHost();

  // Install the per-doc glyph extractor BEFORE any font binary can land —
  // dynamic font loads (FontPicker hover, ensureFontLoaded) fire
  // `onFontRegistered` whenever they finish, and the SDF prewarm bridge
  // consults whatever extractor is currently installed. Without this set,
  // dynamic fonts would fall through to the bitmap pipeline forever.
  setSdfDocExtractor(createDocSdfExtractor(page.sceneGraph));

  // Detach any prior observers, then attach fresh ones to the new scene.
  // Without this, page switches leave prior subscriptions wired to an
  // orphaned SceneGraph — harmless functionally, but the leak compounds
  // across many opens. Three observers:
  //   - sdfReBake — closes the "type new chars into an already-baked
  //     font" gap by re-firing prewarm.onFontRegistered on text mutations
  //   - subsetLoad — closes the "non-latin char with subset not yet
  //     fetched" gap by calling loader.ensureSubsetForCodepoint on each
  //     uncovered codepoint that appears in the doc
  //   - fontLoad — closes the "new (family, weight, italic) tuple
  //     introduced post-bootstrap" gap (multiplayer peer / paste / AI /
  //     undo restoring a node with previously-evicted font). Calls
  //     loader.ensureFontLoaded for any unregistered tuple referenced
  //     by a text node.
  // The prewarm host + loader are singletons created once at app boot, so
  // we only refresh the per-scene binding here.
  activeReBakeUnsub?.();
  activeReBakeUnsub = null;
  activeSubsetLoadUnsub?.();
  activeSubsetLoadUnsub = null;
  activeFontLoadUnsub?.();
  activeFontLoadUnsub = null;
  const prewarm = getSdfPrewarm();
  if (prewarm) {
    activeReBakeUnsub = attachSdfReBakeObserver({
      scene: page.sceneGraph,
      prewarm,
    });
  }
  activeSubsetLoadUnsub = attachSubsetLoadObserver({
    scene: page.sceneGraph,
    loader,
  });
  activeFontLoadUnsub = attachFontLoadObserver({
    scene: page.sceneGraph,
    loader,
  });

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
      `[bootstrapDocumentFonts] doc has ${fontCount} fonts (cap ${cap}). ` +
        `Falling back to lazy bake — typing in new font will have ~50ms latency.`,
    );
  }
  const topNFamilies =
    strategy === 'eager-top-n'
      ? new Set(rankFontsByGlyphCount(scanned).slice(0, cap).map((f) => f.family))
      : undefined;
  setSdfDocStrategy({ strategy, topNFamilies });

  if (scanned.length === 0) return { scanned, failed: [] };

  // Hybrid lazy load: pull every font the IndexedDB cache already has
  // (across BOTH stores) and eagerly register the ones the open doc
  // references. Non-doc cached fonts wait for the picker to ask for them.
  // The big win: a session that re-opens an existing doc with non-bundled
  // fonts hits zero fontsource CDN fetches for the doc-scanned tuples.
  const cached = await loadCachedFonts();
  const cachedByTuple = new Map<string, CachedFontEntry>();
  for (const entry of cached) {
    // Per-tuple deterministic pick: only the canonical subset is eligible
    // for warm-cache eager registration. Multi-subset fonts persist one
    // entry per fetched subset (`'latin'`, `'cyrillic'`, …) — without this
    // filter, `Map.set` would last-write-win on whatever subset the IDB
    // getAll() loop yields last, so the wrong binary could reach
    // `registerFont` and lock in the wrong canonical metrics. Single-binary
    // fonts (variable-axis bundles, uploads) have `subsetTag === undefined`
    // and stay eligible. Non-canonical persisted entries (`'cyrillic'`,
    // `'greek-ext'`, …) get handled by the deferred-subset lazy loader
    // when a covered codepoint actually appears.
    if (entry.subsetTag !== undefined && entry.subsetTag !== 'latin') continue;
    cachedByTuple.set(tupleKey(entry.family, entry.weight, entry.italic), entry);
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
          await registerFont(font.family, hit.ttf, {
            weight: font.weight,
            italic: font.italic,
          });
          touchFont(font.family, font.weight, font.italic, hit.source, hit.subsetTag);
          return;
        } catch (err) {
          console.warn(
            `[bootstrapDocumentFonts] cached binary for ${font.family} ${font.weight}${font.italic ? ' italic' : ''} failed to register — refetching`,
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
          `[bootstrapDocumentFonts] failed to load ${font.family} ${font.weight}${font.italic ? ' italic' : ''}`,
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
