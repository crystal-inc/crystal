import axios from 'axios';
import {
  registerFont,
  preloadCanvasKit,
  createFontLoader,
  createDocSdfExtractor,
  scanDocFonts,
  loadCachedFonts,
  touchFont,
  attachSdfReBakeObserver,
  attachSubsetLoadObserver,
  attachFontLoadObserver,
  type CachedFontEntry,
  type FontLoader,
  type FontManifest,
  type UsedFont,
} from '@repo/renderer';
import type { WorkspacePage } from '@repo/workspace';
import { FONT_LIST } from './fontList';
import { buildFontManifest } from './fontManifest';
import { BUILTIN_CJK_FALLBACK_MANIFEST } from './cjkFallbackManifest';
import { bootstrapMsdfFonts } from './bootstrapMsdfFonts';
import { initSdfPrewarmHost, setSdfDocExtractor, getSdfPrewarm } from './sdfPrewarmHost';

// Vite `?url` imports turn the bundled binary into a fetchable URL the browser
// can `fetch().arrayBuffer()`. The TTFs ship under `apps/web/src/assets/
// fonts/` so the binaries travel with the app and dev/prod both work without
// touching `public/`.
//
// We bundle TWO variable-font binaries — the upright `InterVariable.ttf` and
// the slanted `InterVariable-Italic.ttf`. Both expose a `wght` (weight) axis
// so a single TTF covers every numeric weight (100-900); the rasterizer
// applies `Font.setVariations({ wght })` per call to instance the requested
// weight at rasterization time.
import interVariableUrl from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalicUrl from '@/assets/fonts/InterVariable-Italic.ttf?url';

interface FontEntry {
  family: string;
  weight: number;
  italic: boolean;
  url: string;
  /**
   * Variation axes stamped on this registration. Static MSDF Regular + Bold
   * skip the SDF worker (covered by bundled .fnt atlases), so their axes
   * are unused at bake time — left empty.
   *
   * Italic + bold-italic register a SECOND tuple sharing the same TTF buffer
   * but at a different `wght` axis so the SDF worker bakes the correct
   * weight from the same variable-font binary. Without per-slot axes,
   * `(Inter, 700, italic)` would bake at wght=400 (the TTF's default) and
   * Bold-italic would visually render as Regular-italic.
   */
  axes?: Record<string, number>;
}

// Bundle strategy: Regular + Bold ship as STATIC MSDF (.fnt + .png atlases
// pre-baked at build time, instant first paint). Italic + bold-italic are
// LAZY — we register their Skia typefaces here (so layout measurement
// works) but skip the static .fnt. The SDF prewarm fires on each
// registration and bakes a dynamic MSDF atlas from the variable TTF; the
// per-slot `axes` value drives the worker's `setVariations({ wght })` so
// each weight bakes correctly from one shared buffer.
//
// First-paint cost of italic content: ~200-500ms FOUT until the dynamic
// bake lands. Mitigated by TextShape's cold-start "any-MSDF-of-family"
// fallback rule — italic text shows the upright atlas during the swap
// window instead of going invisible. Cumulative GPU savings vs bundling
// all 4 atlases statically: ~32MB (the two italic 2048×2048 RGBA8 pages).
const FONTS: readonly FontEntry[] = [
  // Regular — static MSDF in apps/web/src/assets/fonts/msdf/Inter-Regular.fnt
  // covers fill rendering; Skia typeface here drives layout measurement.
  { family: 'Inter', weight: 400, italic: false, url: interVariableUrl },
  // Italic — NO static MSDF. SDF prewarm bakes dynamically from the same
  // variable TTF at wght=400.
  { family: 'Inter', weight: 400, italic: true, url: interVariableItalicUrl, axes: { wght: 400 } },
  // Bold-italic — second registration of the SAME italic variable TTF
  // buffer at the 700 slot, with `axes: { wght: 700 }` so the SDF worker
  // bakes the Bold cut from it. Without this slot, Bold-italic text would
  // fall back to the (400, italic) atlas via `getNearestRegistered`'s
  // weight walk and visually render as Regular-italic.
  { family: 'Inter', weight: 700, italic: true, url: interVariableItalicUrl, axes: { wght: 700 } },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch + register the bundled CanvasKit-rasterized fonts.
 *
 * Idempotent while pending — concurrent callers share the same in-flight
 * promise so the binaries are fetched and registered exactly once per
 * attempt. On failure the memo is reset (see catch block) so a later call
 * can retry from a clean state rather than re-handing-out a permanently
 * rejected promise. Must resolve before any text node tries to paint; the
 * engine's first `TextShape.recompute()` calls `getNearestRegistered(...)`
 * which RETURNS NULL when the registry has no entry — the run renders
 * blank, the atlas service's onFontLoaded callback marks the engine dirty
 * once the binary lands, and the next recompute picks up the face.
 *
 * With variable fonts, one TTF per slant covers the full weight range. The
 * rasterizer instantiates the requested weight via `Font.setVariations({
 * wght })`, and the atlas keys distinct weights into distinct tiles so 400
 * and 700 produce visually distinct glyphs from the same source TTF.
 *
 * The first thing we do is kick off `preloadCanvasKit()` so the ~3MB WASM
 * fetch runs in parallel with the font fetches. Without this kick, the WASM
 * download only starts inside the first `registerFont` (which awaits
 * `loadCanvasKit` internally) AFTER the first font arrives — serializing
 * the two largest downloads on workspace open and stretching invisible-text
 * time to font-fetch + WASM-fetch instead of max(font-fetch, WASM-fetch).
 */
export function bootstrapCanvasKitFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    // Kick off the ~3MB WASM fetch in parallel with the font fetches.
    // `loadCanvasKit` is idempotent — the `registerFont` calls below share
    // this same in-flight promise instead of starting a fresh fetch.
    const ckPromise = preloadCanvasKit();
    // Fire MSDF font load in parallel with WASM + bundled CanvasKit fonts.
    // Failure is non-fatal — surfaced via the warning below; dynamic SDF
    // will still cover Inter via the worker bake path.
    const msdfPromise = bootstrapMsdfFonts().catch((err) => {
      console.warn('[bootstrap] MSDF font load failed:', err);
    });
    // Spin up SDF prewarm. The per-doc glyph extractor is installed
    // separately by `bootstrapDocumentFonts` (via `setSdfDocExtractor`) so
    // the host can be initialised before any doc has opened — the prewarm
    // bridge no-ops until an extractor lands.
    initSdfPrewarmHost();
    try {
      // Static MSDF must land BEFORE `registerFont` fires for the bundled
      // Inter TTFs — `registerFont` triggers `onFontRegistered`, which runs
      // the per-doc SDF prewarm extractor. The extractor's guard
      // `if (hasMsdfFont(...)) return new Set()` only kicks if the static
      // entry is already in the registry. Without this serialisation the
      // dynamic SDF worker re-rasterises Inter from the TTF and overwrites
      // the bundled atlas in the registry (visible as repeated PixiJS
      // `[Cache] already has key: Inter-400-normal-MSDF-bitmap` warnings).
      // MSDF fetches (4 small .fnt + .png pairs) parallel-fetch with the
      // WASM and TTFs above, so this await typically adds zero wall-clock
      // time — it just enforces the ordering at the registration step.
      await msdfPromise;
      // Routes through axios (the project's standard HTTP client) so non-2xx
      // responses throw automatically with a structured error — matches the
      // renderer's `DEFAULT_FETCHER` shape. Without this, a 404/500 would
      // return HTML error-page bytes that Skia hands to `MakeTypefaceFromData`,
      // surfacing as a cryptic "returned null" error instead of the actual
      // HTTP status. Axios's `arraybuffer` responseType bypasses JSON parsing
      // so the TTF bytes round-trip cleanly.
      await Promise.all(
        FONTS.map(async (f) => {
          try {
            const res = await axios.get<ArrayBuffer>(f.url, { responseType: 'arraybuffer' });
            await registerFont(f.family, res.data, {
              weight: f.weight,
              italic: f.italic,
              axes: f.axes,
            });
          } catch (err) {
            // Surface URL + status when present (axios attaches `response`
            // on non-2xx); the message is what shows in the console + any
            // future telemetry sink.
            const status = (err as { response?: { status?: number } }).response?.status;
            const detail = status !== undefined ? ` — HTTP ${status}` : '';
            throw new Error(`Bundled font fetch failed: ${f.url}${detail}`, { cause: err });
          }
        }),
      );
      // Belt-and-braces: ensure CanvasKit is fully ready before we resolve.
      // `registerFont` already awaits it internally, but if FONTS is ever
      // empty (or a future caller observes `bootstrapped` resolution to gate
      // CK-dependent work), this guarantees the WASM is live.
      await ckPromise;
    } catch (err) {
      // Reset so a subsequent call can retry — without this, a transient
      // network failure permanently breaks text rendering until reload.
      // Re-throw so callers observing the promise see the failure.
      bootstrapped = null;
      console.error('[bootstrapCanvasKitFonts] bundled font registration failed:', err);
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
 * picker fires a CSS-then-binary fetch and Skia has the typeface ready by
 * the time the user clicks.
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
  // Defensive: `bootstrapCanvasKitFonts` is the only caller of
  // `initSdfPrewarmHost`, and it runs from CanvasRoot mount. Workspace
  // bootstrap (which invokes `bootstrapDocumentFonts`) can fire BEFORE
  // CanvasRoot mounts — in which case `getSdfPrewarm()` returns null and
  // the re-bake observer below silently no-ops, leaving Bug 1's gap open.
  // Calling init here guarantees the prewarm singleton exists no matter
  // which path mounts first. `initSdfPrewarmHost` is idempotent, so the
  // CanvasRoot mount path stays a safe no-op.
  initSdfPrewarmHost();

  // Await static MSDF registration BEFORE installing the doc extractor.
  // Without this serialization, a race occurs between `bootstrapCanvasKitFonts`
  // (which loads static Inter MSDF) and `bootstrapDocumentFonts` (running on
  // the workspace boot path in parallel): if the extractor is installed and
  // `ensureFontLoaded('Inter')` fires `onFontRegistered` BEFORE static MSDF
  // registers, the extractor sees `isStaticMsdfFont('Inter', 400, false)
  // === false`, the dynamic SDF worker bakes Inter from the TTF, and
  // `buildDynamicBitmapFont` OVERWRITES the static MSDF registry slot. End
  // result: the high-quality bundled atlas is replaced by a runtime-baked
  // one whose `chars` dict only covers the doc's current codepoints.
  // `bootstrapMsdfFonts` is idempotent so this is a no-op once it has
  // resolved on a prior call.
  await bootstrapMsdfFonts().catch((err) => {
    console.warn('[bootstrapDocumentFonts] MSDF font bootstrap failed (continuing):', err);
  });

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
  if (scanned.length === 0) return { scanned, failed: [] };

  // Hybrid lazy load: pull every font the IndexedDB cache already has
  // (across BOTH stores) and eagerly register the ones the open doc
  // references. Non-doc cached fonts wait for the picker to ask for them.
  // The big win: a session that re-opens an existing doc with non-bundled
  // fonts hits zero fontsource CDN fetches for the doc-scanned tuples.
  const cached = await loadCachedFonts();
  const cachedByTuple = new Map<string, CachedFontEntry>();
  for (const entry of cached) {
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
          void touchFont(font.family, font.weight, font.italic, hit.source);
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
