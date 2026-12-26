import { findDocumentFonts } from '@repo/workspace/resources';
import { registerDocumentFonts } from './findDocumentFont';
import { registerBundledVariableWeight } from './registerBundledVariableWeight';
import {
  createFontLoader,
  loadCachedFonts,
  touchFont,
  attachFontLoadObserver,
  registerFont,
  setCurrentDocFontCount,
  type CachedFontEntry,
  type FontLoader,
} from '@repo/renderer';
import {
  fontTupleKey,
  scanDocFonts,
  type UsedFont,
  type UsedFontUsage,
} from '@repo/engine/nodes';
import type { WorkspacePage, WorkspaceFontResource } from '@repo/workspace';
import { FONT_LIST } from './fontList';
import { buildFontManifest } from './fontManifest';

const E2E_FONT_MANIFEST_OVERRIDES =
  import.meta.env?.VITE_E2E === 'true'
    ? {
        Lobster: {
          family: 'Lobster',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'fontsource-api' as const,
          urlTemplate: 'http://127.0.0.1:4174/v1/fonts/lobster',
          subsetUrlTemplate:
            'http://127.0.0.1:4174/fonts/lobster/{subset}-{weight}-{style}.ttf',
          approxBytes: 102_952,
        },
      }
    : undefined;

// ---------- lazy loader singleton + document pre-scan ----------

let sharedLoader: FontLoader | null = null;

/**
 * Lazily-constructed singleton font loader. Defaults to a manifest built
 * from `FONT_LIST` (the designer-visible picker catalog) routed through
 * the Fontsource metadata API and its per-subset binaries.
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
    sharedLoader = createFontLoader({
      manifest: buildFontManifest(FONT_LIST, E2E_FONT_MANIFEST_OVERRIDES),
    });
  }
  return sharedLoader;
}

/**
 * Pre-warm every (family, weight, italic) tuple referenced by the open
 * document's text nodes. Called after the workspace doc loads and BEFORE
 * the engine starts rendering text: every fetch fires in parallel, then
 * resolves whenever the slowest one lands.
 *
 * Bundled families (Inter) skip through the loader as a no-op when they're
 * absent from the manifest. Families in the manifest but already loaded
 * resolve immediately via the loader's internal state tracking.
 *
 * Failures inside one family's fetch don't block the others: the bootstrap
 * resolves with `{ failed: UsedFont[] }` so the caller can surface UI /
 * telemetry without rolling back the whole open.
 */
interface DocumentFontBootstrapResult {
  scanned: readonly UsedFont[];
  failed: readonly UsedFont[];
}

/**
 * A document's fonts on their way in. `local` settles once every face the
 * document carries or this device has cached is registered (or has failed):
 * text measured after it measures against the document's own faces rather
 * than against a fallback it would have to measure again. `done` also waits
 * for the faces fetched from the network.
 */
export interface DocumentFontLoad {
  readonly local: Promise<void>;
  readonly done: Promise<DocumentFontBootstrapResult>;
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
   * Re-pointing at the scene the handle already observes only re-claims the
   * slot: that observer has already probed the page and watches every change
   * since, so a fresh one would read every text node again for nothing.
   */
  rewireForScene(scene: WorkspacePage['sceneGraph']): void;
  /**
   * True when THIS handle is still the current owner of the shared font-count
   * slot. A loser bootstrap whose ownership was claimed by the winner reads
   * false here. It lets the fire-and-forget `loadDocumentFonts` gate its
   * shared font-count write on "am I still the current owner?" so a loser that
   * resolves AFTER the winner can't trample the slot.
   */
  isCurrent(): boolean;
  /**
   * Detach this handle's font-load observer. Idempotent: second call is a
   * no-op. Only resets the shared doc font count when this handle is still the
   * current owner, so a loser bootstrap's dispose can't clobber the winner.
   */
  dispose(): void;
}

/**
 * A face the document does not hold: the catalogue's, else the app's own
 * variable face when its axis covers the weight. The catalogue has no face for
 * a weight between its steps (an imported page's Inter 375), and the bundled
 * Inter draws that instance exactly; without it the canvas drew the nearest
 * registered weight and a detached render failed the weight as missing.
 */
async function loadCatalogueFont(
  loader: FontLoader,
  font: UsedFont,
): Promise<void> {
  let loadError: unknown = null;
  try {
    await loader.ensureFontLoaded(font.family, font.weight, font.italic);
  } catch (error) {
    loadError = error;
  }
  if (await registerBundledVariableWeight(font).catch(() => false)) return;
  if (loadError !== null) throw loadError;
}

export function createDocObserverHandle(
  initialScene: WorkspacePage['sceneGraph'],
  loader: FontLoader = getSharedFontLoader(),
  getEmbeddedFonts: () => readonly WorkspaceFontResource[] = () => [],
  /**
   * `scanDocFontUsages(initialScene)` when the caller already holds it, so the
   * observer's attach-time probe does not scan the page a second time. Used
   * for the initial scene only; a later scene is always scanned.
   */
  initialUsages?: readonly UsedFontUsage[],
): DocObserverHandle {
  // This handle's ownership identity for the shared font-count slot.
  const documentLoader: FontLoader = {
    ...loader,
    async ensureFontLoaded(family, weight, italic) {
      const stored = findDocumentFonts(
        getEmbeddedFonts(),
        family,
        weight,
        italic,
      );
      if (!stored.length)
        return loadCatalogueFont(loader, { family, weight, italic });
      await registerDocumentFonts(stored, family, weight, italic);
    },
  };
  const token: object = {};
  let fontLoadUnsub: (() => void) | null = null;
  let observedScene: WorkspacePage['sceneGraph'] | null = null;
  let disposed = false;

  function attach(
    scene: WorkspacePage['sceneGraph'],
    usages?: readonly UsedFontUsage[],
  ): void {
    if (disposed) return;

    // Claim ownership of the shared harfbuzz font-count slot (last attach
    // wins), so `isCurrent()` and the dispose reset resolve deterministically.
    currentObserverToken = token;

    // Already observing this scene: the live observer probed it at attach and
    // has seen every batch since. The first page's publication re-points the
    // handle at the very scene it was created for, and re-attaching there
    // re-read every text node of the page on open.
    if (fontLoadUnsub && observedScene === scene) return;

    // Detach the prior subscription registered by THIS handle (page switch
    // within the same workspace). New handles never see leftovers because
    // their local closure starts empty.
    fontLoadUnsub?.();
    fontLoadUnsub = null;

    // The font-load observer keeps the harfbuzz byte-bus fed as new (family,
    // weight, italic) tuples enter the doc (typing, a multiplayer peer, a
    // page switch) so render-core always has the bytes it needs to paint.
    fontLoadUnsub = attachFontLoadObserver({
      scene,
      loader: documentLoader,
      initialUsages: usages,
    });
    observedScene = scene;
  }

  attach(initialScene, initialUsages);

  return {
    rewireForScene: (scene) => attach(scene),
    isCurrent() {
      return currentObserverToken === token;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      fontLoadUnsub?.();
      fontLoadUnsub = null;
      observedScene = null;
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
 * + text mutations keep the byte-bus fed: `loadDocumentFonts` only does
 * the one-shot warm-up.
 *
 * `handle` is THIS bootstrap's `DocObserverHandle`. It gates the shared
 * `setCurrentDocFontCount` write: under a StrictMode double-mount the loser's
 * fire-and-forget call can resolve AFTER the winner has published its own
 * font-count, so we bail BEFORE touching the slot once `handle.isCurrent()`
 * reads false. When no handle is passed (standalone tests, custom callers)
 * the write always runs.
 *
 * `scanned` is the page's font scan when the caller already holds one (the
 * same scan it handed the observer); omitted, the page is scanned here.
 */
export function loadDocumentFonts(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
  handle?: DocObserverHandle,
  embedded: readonly WorkspaceFontResource[] = [],
  scanned: readonly UsedFont[] = scanDocFonts(page.sceneGraph),
): Promise<DocumentFontBootstrapResult> {
  return startDocumentFontLoad(page, loader, handle, embedded, scanned).done;
}

/** {@link loadDocumentFonts}, telling apart the faces already on this device. */
export function startDocumentFontLoad(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
  handle?: DocObserverHandle,
  embedded: readonly WorkspaceFontResource[] = [],
  scanned: readonly UsedFont[] = scanDocFonts(page.sceneGraph),
): DocumentFontLoad {
  const fontCount = new Set(
    documentFontRequirements(scanned, embedded).map((f) =>
      fontTupleKey(f.family, f.weight, f.italic),
    ),
  ).size;

  // Ownership gate for the shared font-count write below. A StrictMode loser
  // bootstrap that the winner already superseded reads `isCurrent() === false`
  // and bails here. It never tramples the winner's font-count. The winner
  // (and any standalone caller without a handle) writes.
  if (handle === undefined || handle.isCurrent()) {
    // Tell the harfbuzzjs fontRegistry how many distinct fonts the doc
    // references so its dynamic LRU cap grows to fit. Without this, a doc
    // referencing more fonts than the device-memory-derived baseline would
    // see its own fonts evicted by the parallel `registerFont` fan-out
    // below: tofu / fallback rendering until each evicted font reloads on
    // demand. MUST happen BEFORE the fan-out so the first eviction check
    // already sees the inflated cap.
    setCurrentDocFontCount(fontCount);
  }

  return startFontsResident(scanned, loader, embedded);
}

/** Saved fallback faces participate in shaping without being named by a text node. */
function documentFontRequirements(
  scanned: readonly UsedFont[],
  embedded: readonly WorkspaceFontResource[],
): readonly UsedFont[] {
  if (scanned.length === 0 || !embedded.some((font) => font.isFallback))
    return scanned;
  const seen = new Set(
    scanned.map((font) => fontTupleKey(font.family, font.weight, font.italic)),
  );
  const fallbacks: UsedFont[] = [];
  for (const font of embedded) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    if (!font.isFallback || seen.has(key)) continue;
    seen.add(key);
    fallbacks.push({
      family: font.family,
      weight: font.weight,
      italic: font.italic,
    });
  }
  return fallbacks.length ? [...scanned, ...fallbacks] : scanned;
}

/**
 * Make every font a page references resident in the harfbuzz registry.
 *
 * Cache-first: a tuple already in the IndexedDB font cache is registered from
 * those bytes, so re-opening a document with non-bundled fonts costs zero CDN
 * fetches; only the misses go through the loader. Failures are collected, never
 * thrown: a document with one unreachable font still renders the rest.
 *
 * Deliberately free of shared-module writes, so callers that are NOT the open
 * editor document (an offscreen preview bake, for example) can make a
 * document's fonts resident without touching the editor's registry policy.
 * `loadDocumentFonts` is the editor's wrapper that adds that policy.
 */
export function ensureDocumentFontsResident(
  page: Pick<WorkspacePage, 'sceneGraph'>,
  loader: FontLoader = getSharedFontLoader(),
  scanned: readonly UsedFont[] = scanDocFonts(page.sceneGraph),
  embedded: readonly WorkspaceFontResource[] = [],
): Promise<DocumentFontBootstrapResult> {
  return ensureFontsResident(scanned, loader, embedded);
}

/** `ensureDocumentFontsResident` for fonts already scanned, with no page at hand. */
export function ensureFontsResident(
  scanned: readonly UsedFont[],
  loader: FontLoader = getSharedFontLoader(),
  embedded: readonly WorkspaceFontResource[] = [],
): Promise<DocumentFontBootstrapResult> {
  return startFontsResident(scanned, loader, embedded).done;
}

function startFontsResident(
  scanned: readonly UsedFont[],
  loader: FontLoader,
  embedded: readonly WorkspaceFontResource[],
): DocumentFontLoad {
  const failed: UsedFont[] = [];
  // Each face's local step answers with the face when it still needs the
  // network (no copy here, or a cached copy that would not register).
  const localSteps = registerLocalFonts(scanned, embedded, failed);
  // A face goes to the network as soon as its own local step answers.
  const remote = localSteps.then((steps) =>
    Promise.all(
      steps.map(async (step) => {
        const font = await step;
        if (font === null) return;
        try {
          await loadCatalogueFont(loader, font);
        } catch (err) {
          failed.push(font);
          console.warn(
            `[loadDocumentFonts] failed to load ${font.family} ${font.weight}${font.italic ? ' italic' : ''}`,
            err,
          );
        }
      }),
    ),
  );
  return {
    local: localSteps.then(
      (steps) => Promise.all(steps).then(() => undefined),
      () => undefined,
    ),
    done: remote.then(() => ({ scanned, failed })),
  };
}

async function registerLocalFonts(
  scanned: readonly UsedFont[],
  embedded: readonly WorkspaceFontResource[],
  failed: UsedFont[],
): Promise<readonly Promise<UsedFont | null>[]> {
  const required = documentFontRequirements(scanned, embedded);
  if (required.length === 0) return [];

  // Embedded faces own their tuples, including saved fallbacks. Read only
  // the remaining tuples' canonical binaries from both persistence stores;
  // unrelated families and deferred subsets stay on disk.
  const cacheRequired = required.filter(
    (font) =>
      !findDocumentFonts(embedded, font.family, font.weight, font.italic)
        .length,
  );
  const cached = cacheRequired.length
    ? await loadCachedFonts(cacheRequired)
    : [];
  const cachedByTuple = new Map<string, CachedFontEntry>();
  // Two-pass deterministic preference, independent of IDB enumeration order:
  //   pass 1: accept ONLY canonical multi-subset entries (`subsetTag === 'latin'`).
  //   pass 2: fill in current single-binary entries (`subsetTag === undefined`)
  //            for tuples not already covered by pass 1.
  // The previous one-pass loop with `Map.set` was last-write-wins, so on a
  // tuple that has BOTH a 'latin' AND a single-binary undefined entry the result
  // depended on IDB's `getAll()` ordering. With the two-pass approach,
  // 'latin' always wins when present: single source of truth for the
  // warm-cache canonical pick.
  // Non-canonical subset entries (`'cyrillic'`, `'greek-ext'`, …) are NOT
  // eligible here. They get handled by the deferred-subset lazy loader
  // when a covered codepoint actually appears.
  for (const entry of cached) {
    if (entry.subsetTag !== 'latin') continue;
    cachedByTuple.set(
      fontTupleKey(entry.family, entry.weight, entry.italic),
      entry,
    );
  }
  for (const entry of cached) {
    if (entry.subsetTag !== undefined) continue;
    const k = fontTupleKey(entry.family, entry.weight, entry.italic);
    if (cachedByTuple.has(k)) continue;
    cachedByTuple.set(k, entry);
  }

  return required.map(async (font): Promise<UsedFont | null> => {
    const exact = findDocumentFonts(
      embedded,
      font.family,
      font.weight,
      font.italic,
    );
    if (exact.length) {
      try {
        await registerDocumentFonts(
          exact,
          font.family,
          font.weight,
          font.italic,
        );
      } catch (error) {
        failed.push(font);
        console.warn(
          `[loadDocumentFonts] exact document font failed for ${font.family}`,
          error,
        );
      }
      return null;
    }
    const hit = cachedByTuple.get(
      fontTupleKey(font.family, font.weight, font.italic),
    );
    if (hit) {
      // Cache hit: register the cached TTF directly and bump LRU
      // position. Skips both the manifest CSS fetch and the binary
      // fetch entirely. Failures here drop through to the network path
      // below: a corrupt cached binary shouldn't black-hole the font.
      try {
        // Preserve persisted axes when available; otherwise default to
        // `{ wght: weight }`, which pins the right weight on a variable
        // binary. The registry drops `wght` from a static binary (older
        // cache records carry one on static faces too).
        const axes = hit.axes ?? { wght: font.weight };
        await registerFont(font.family, hit.ttf, {
          weight: font.weight,
          italic: font.italic,
          axes,
        });
        touchFont(
          font.family,
          font.weight,
          font.italic,
          hit.source,
          hit.subsetTag,
        );
        return null;
      } catch (err) {
        console.warn(
          `[loadDocumentFonts] cached binary for ${font.family} ${font.weight}${font.italic ? ' italic' : ''} failed to register: refetching`,
          err,
        );
        // Falls through to the loader.
      }
    }
    return font;
  });
}
