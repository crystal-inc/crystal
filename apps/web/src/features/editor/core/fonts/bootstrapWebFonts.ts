import {
  loadHarfBuzz,
  createFontLoader,
  loadCachedFonts,
  touchFont,
  attachFontLoadObserver,
  registerFont,
  setCurrentDocFontCount,
  type CachedFontEntry,
  type FontLoader,
} from '@repo/renderer';
import { fontTupleKey, scanDocFonts, type UsedFont } from '@repo/engine/nodes';
import type { WorkspacePage } from '@repo/workspace';
import axios from 'axios';
import interVariable from '@/assets/fonts/InterVariable.ttf?url';
import interVariableItalic from '@/assets/fonts/InterVariable-Italic.ttf?url';
import { FONT_LIST } from './fontList';
import { buildFontManifest } from './fontManifest';

// Inter ships as two variable TTFs (one per slant), each covering the full
// weight range. These four (weight, italic) slots are the bundled default the
// canvas paints from; the rasterizer instantiates each weight via the `wght`
// axis.
const INTER_SLOTS: readonly { weight: number; italic: boolean }[] = [
  { weight: 400, italic: false },
  { weight: 700, italic: false },
  { weight: 400, italic: true },
  { weight: 700, italic: true },
];

let bootstrapped: Promise<void> | null = null;

/**
 * Fetch + register the bundled Inter font binaries with harfbuzzjs.
 *
 * Idempotent while pending — concurrent callers share the same in-flight
 * promise so the binaries are fetched and registered exactly once per
 * attempt. On failure the memo is reset (see catch block) so a later call
 * can retry from a clean state rather than re-handing-out a permanently
 * rejected promise. Must resolve before any text node tries to paint: the
 * registration puts each (weight, italic) slot on the harfbuzz byte-bus,
 * and render-core reads those bytes (via `onFontRegistered`) to shape +
 * paint Inter natively through Skia.
 *
 * Inter ships as two variable TTFs (regular + italic); one TTF per slant
 * covers the full weight range, and the rasterizer instantiates the
 * requested weight via the `wght` axis, so 400 and 700 produce visually
 * distinct glyphs from the same source TTF. `bundled: true` marks each slot
 * as local full-coverage so a covered codepoint never triggers a remote
 * fontsource fetch. Layout (Canvas2D + harfbuzzjs shaping) and the PM
 * editor's CSS @font-face both consume the same registration.
 *
 * The first thing we do is kick off `loadHarfBuzz()` so the harfbuzzjs
 * module init runs in parallel with the font fetches. Without this kick,
 * harfbuzzjs only initialises inside the first `registerFont` (which awaits
 * `loadHarfBuzz` internally) AFTER the first font arrives — serializing
 * the two steps on workspace open.
 */
export function bootstrapBundledFonts(): Promise<void> {
  if (bootstrapped) return bootstrapped;
  bootstrapped = (async () => {
    // Kick off harfbuzzjs init in parallel with the font fetches.
    // `loadHarfBuzz` is idempotent — the `registerFont` calls below share
    // this same in-flight promise instead of starting a fresh init.
    const hbPromise = loadHarfBuzz();
    try {
      // Fetch the two Inter variable TTFs (one per slant) and register all
      // four (weight, italic) slots with harfbuzzjs + document.fonts. The
      // regular TTF backs both non-italic slots, the italic TTF both italic
      // slots — the `wght` axis distinguishes 400 from 700.
      const [regularBuffer, italicBuffer] = await Promise.all([
        axios
          .get<ArrayBuffer>(interVariable, { responseType: 'arraybuffer' })
          .then((r) => r.data),
        axios
          .get<ArrayBuffer>(interVariableItalic, { responseType: 'arraybuffer' })
          .then((r) => r.data),
      ]);
      await Promise.all(
        INTER_SLOTS.map((slot) =>
          registerFont('Inter', slot.italic ? italicBuffer : regularBuffer, {
            weight: slot.weight,
            italic: slot.italic,
            axes: { wght: slot.weight },
            // Local full-coverage TTF — the font-load observer never fires a
            // remote fontsource fetch for a covered Inter codepoint.
            bundled: true,
          }),
        ),
      );
      // Belt-and-braces: ensure harfbuzzjs is fully ready before we resolve.
      // `registerFont` already awaits it internally, but if a future caller
      // observes `bootstrapped` resolution to gate HB-dependent work, this
      // guarantees the WASM is live.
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
 * Lazily-constructed singleton font loader. Defaults to a manifest built
 * from `FONT_LIST` (the designer-visible picker catalog) routed through
 * the Google Fonts CSS2 API via `urlType: 'css-then-binary'`.
 *
 * That default is what makes FontPicker hover-preload actually work:
 * `ensureFontLoaded` is a no-op for families absent from the manifest,
 * so the picker's 50+ Google Fonts would otherwise silently fall back to
 * bundled Inter on canvas. With this default, hovering Montserrat in the
 * picker fires a CSS-then-binary fetch and the typeface is registered with
 * harfbuzzjs by the time the user clicks.
 */
export function getSharedFontLoader(): FontLoader {
  if (!sharedLoader) {
    sharedLoader = createFontLoader({ manifest: buildFontManifest(FONT_LIST) });
  }
  return sharedLoader;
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
interface DocumentFontBootstrapResult {
  scanned: readonly UsedFont[];
  failed: readonly UsedFont[];
}

/**
 * Module-level token identifying which `DocObserverHandle` currently owns the
 * shared harfbuzz doc-font-count slot. Each `attach` claims ownership (last
 * attach wins), mirroring how a page switch re-points the live observer. Under
 * a StrictMode double-mount the loser bootstrap reads `isCurrent() === false`
 * and leaves the winner's font-count write untouched.
 */
let currentObserverToken: object | null = null;

/**
 * Per-bootstrap handle owning the per-doc font-load observer.
 *
 * Replaces a previous module-level singleton design that broke under
 * StrictMode-concurrent bootstraps: the loser's teardown could detach the
 * winner's observer because both shared one set of module slots. Here each
 * call to `createDocObserverHandle` gets its own captured unsub; dispose
 * only tears down THIS handle's state. Ownership of the shared harfbuzz
 * font-count slot is tracked by a per-handle token, so a loser bootstrap's
 * dispose can't clobber the winner.
 */
export interface DocObserverHandle {
  /**
   * Re-point this handle at a new scene (page switch). Detaches the prior
   * font-load observer attached by THIS handle and installs a fresh one for
   * the new scene, and re-claims ownership of the shared font-count slot.
   */
  rewireForScene(scene: WorkspacePage['sceneGraph']): void;
  /**
   * True when THIS handle is still the current owner of the shared font-count
   * slot. A loser bootstrap whose ownership was claimed by the winner reads
   * false here — it lets the fire-and-forget `loadDocumentFonts` gate its
   * shared font-count write on "am I still the current owner?" so a loser that
   * resolves AFTER the winner can't trample the slot.
   */
  isCurrent(): boolean;
  /**
   * Detach this handle's font-load observer. Idempotent — second call is a
   * no-op. Only resets the shared doc font count when this handle is still the
   * current owner, so a loser bootstrap's dispose can't clobber the winner.
   */
  dispose(): void;
}

export function createDocObserverHandle(
  initialScene: WorkspacePage['sceneGraph'],
  loader: FontLoader = getSharedFontLoader(),
): DocObserverHandle {
  // This handle's ownership identity for the shared font-count slot.
  const token: object = {};
  let fontLoadUnsub: (() => void) | null = null;
  let disposed = false;

  function attach(scene: WorkspacePage['sceneGraph']): void {
    if (disposed) return;

    // Detach the prior subscription registered by THIS handle (page switch
    // within the same workspace). New handles never see leftovers because
    // their local closure starts empty.
    fontLoadUnsub?.();
    fontLoadUnsub = null;

    // Claim ownership of the shared harfbuzz font-count slot (last attach
    // wins), so `isCurrent()` and the dispose reset resolve deterministically.
    currentObserverToken = token;

    // The font-load observer keeps the harfbuzz byte-bus fed as new (family,
    // weight, italic) tuples enter the doc — typing, a multiplayer peer, a
    // page switch — so render-core always has the bytes it needs to paint.
    fontLoadUnsub = attachFontLoadObserver({ scene, loader });
  }

  attach(initialScene);

  return {
    rewireForScene: attach,
    isCurrent() {
      return currentObserverToken === token;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      fontLoadUnsub?.();
      fontLoadUnsub = null;
      // Only reset the shared font-count when THIS handle still owns it. A
      // concurrent bootstrap that won the StrictMode race already claimed the
      // slot; clearing it here would yank the winner's LRU sizing.
      if (currentObserverToken === token) {
        currentObserverToken = null;
        setCurrentDocFontCount(0);
      }
    },
  };
}

/**
 * Document pre-scan: scan the doc for every (family, weight, italic) tuple
 * referenced by text nodes, then fan out parallel warm-cache reads + loader
 * fetches for each. Caller should also have called
 * `createDocObserverHandle(scene)` so subsequent dynamic font registers
 * + text mutations keep the byte-bus fed — `loadDocumentFonts` only does
 * the one-shot warm-up.
 *
 * `handle` is THIS bootstrap's `DocObserverHandle`. It gates the shared
 * `setCurrentDocFontCount` write: under a StrictMode double-mount the loser's
 * fire-and-forget call can resolve AFTER the winner has published its own
 * font-count, so we bail BEFORE touching the slot once `handle.isCurrent()`
 * reads false. When no handle is passed (standalone tests, custom callers)
 * the write always runs.
 */
export async function loadDocumentFonts(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
  handle?: DocObserverHandle,
): Promise<DocumentFontBootstrapResult> {
  const scanned = scanDocFonts(page.sceneGraph);
  const fontCount = new Set(
    scanned.map((f) => fontTupleKey(f.family, f.weight, f.italic)),
  ).size;

  // Ownership gate for the shared font-count write below. A StrictMode loser
  // bootstrap that the winner already superseded reads `isCurrent() === false`
  // and bails here — it never tramples the winner's font-count. The winner
  // (and any standalone caller without a handle) writes.
  if (handle === undefined || handle.isCurrent()) {
    // Tell the harfbuzzjs fontRegistry how many distinct fonts the doc
    // references so its dynamic LRU cap grows to fit. Without this, a doc
    // referencing more fonts than the device-memory-derived baseline would
    // see its own fonts evicted by the parallel `registerFont` fan-out
    // below — tofu / fallback rendering until each evicted font reloads on
    // demand. MUST happen BEFORE the fan-out so the first eviction check
    // already sees the inflated cap.
    setCurrentDocFontCount(fontCount);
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
  //   pass 2 — fill in current single-binary entries (`subsetTag === undefined`)
  //            for tuples not already covered by pass 1.
  // The previous one-pass loop with `Map.set` was last-write-wins, so on a
  // tuple that has BOTH a 'latin' AND a single-binary undefined entry the result
  // depended on IDB's `getAll()` ordering. With the two-pass approach,
  // 'latin' always wins when present — single source of truth for the
  // warm-cache canonical pick.
  // Non-canonical subset entries (`'cyrillic'`, `'greek-ext'`, …) are NOT
  // eligible here — they get handled by the deferred-subset lazy loader
  // when a covered codepoint actually appears.
  for (const entry of cached) {
    if (entry.subsetTag !== 'latin') continue;
    cachedByTuple.set(fontTupleKey(entry.family, entry.weight, entry.italic), entry);
  }
  for (const entry of cached) {
    if (entry.subsetTag !== undefined) continue;
    const k = fontTupleKey(entry.family, entry.weight, entry.italic);
    if (cachedByTuple.has(k)) continue;
    cachedByTuple.set(k, entry);
  }

  const failed: UsedFont[] = [];
  await Promise.all(
    scanned.map(async (font) => {
      const hit = cachedByTuple.get(fontTupleKey(font.family, font.weight, font.italic));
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
