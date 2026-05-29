import { Cache, type BitmapFont } from 'pixi.js';
import type { RegisteredFont } from '../harfbuzzjs/fontRegistry';
import { getCoveringFont, getRegistered } from '../harfbuzzjs/fontRegistry';
import { msdfBitmapCacheKeyFromFamily, msdfBitmapFontFamily } from '../keys';
import type { SdfWorkerHost } from './sdfWorkerHost';
import type { SdfWorkerPool } from './sdfWorkerPool';
import type {
  BakeSlice,
  BuildDynamicBitmapFontInput,
  BuildDynamicBitmapFontResult,
} from './sdfFontBuilder';
import { appendGlyphsToFont } from './sdfFontBuilder';
import type { SdfBitmapFontStore } from './sdfBitmapFontStore';
import { setActiveFontStore } from './activeFontStore';
import { notifyMsdfUpdated } from '../msdf';
import { seedStaticAtlasAtlasState } from './seedStaticAtlasAtlasState';

/**
 * The extractor maps each covering subset typeface to the codepoints
 * (with their cmap glyph IDs) that subset should bake. Single-subset
 * families produce one entry; multi-subset families (Latin + Latin-Ext +
 * Cyrillic + …) produce one entry per registered subset typeface so the
 * BitmapFont's chars dict ends up as a union across every subset.
 *
 * Per-typeface bucketing is needed because each SDF worker call takes ONE
 * TTF buffer and shapes the passed glyph IDs against it — if we mixed
 * codepoints from different subsets into one bucket, the worker would
 * resolve foreign glyph IDs against the wrong typeface and bake garbage
 * (or zero-width tiles for `.notdef`).
 */
export type ExtractedGlyphsByTypeface = Map<RegisteredFont, Map<number, number>>;

export interface CreateSdfPrewarmOpts {
  /**
   * Bake dispatcher — either a single `SdfWorkerHost` (one worker) or a
   * `SdfWorkerPool` (N workers, round-robin). Both expose the same
   * `initWasm` / `generate` / `destroy` surface; the prewarm only ever
   * calls `generate`, so it doesn't care which one it gets.
   */
  workerHost: SdfWorkerHost | SdfWorkerPool;
  buildDynamicFont: (input: BuildDynamicBitmapFontInput) => BuildDynamicBitmapFontResult;
  /**
   * For the just-registered font, return the per-typeface codepoint→glyphId
   * mapping the SDF worker should bake. The codepoints are what PixiJS
   * BitmapText uses to look up glyphs at render time; glyph IDs are what
   * HarfBuzz uses internally for outline extraction. Per-typeface bucketing
   * (vs one flat Map) lets the prewarm do one worker call per registered
   * subset, then merge all resulting tiles into a single BitmapFont under
   * the tuple's canonical cache key.
   */
  scanUsedGlyphsFor: (entry: RegisteredFont) => Promise<ExtractedGlyphsByTypeface>;
  sdfSize: number;
  pxRange: number;
  /**
   * Optional store threaded into `buildDynamicFont` so the builder can
   * commit each slice's `glyphPathsSvg` alongside the BitmapFont under the
   * same `(fontHash, weight, italic, axesKey)` slot. The stroke renderer
   * reads paths back from this store without re-running the worker.
   * Omitting it keeps the renderer in fill-only mode.
   */
  bitmapFontStore?: SdfBitmapFontStore;
}

export interface SdfPrewarm {
  onFontRegistered(entry: RegisteredFont): Promise<void>;
  /**
   * Append the supplied codepoints to an existing BitmapFont's atlas in
   * place, without rebuilding. Returns `true` when the append succeeded;
   * `false` when the caller should fall back to a full re-bake via
   * `onFontRegistered` (no atlas state, or the new glyphs would overflow
   * the atlas).
   *
   * `newCodepoints` is supplied by the caller (typically `sdfReBakeObserver`
   * which already computed the diff between doc codepoints and `font.chars`).
   * Routing the new-codepoint set through here — instead of re-querying the
   * eager extractor — keeps the bake scoped to the chars the user just
   * typed (1 codepoint ≈ 5ms) rather than the entire cmap (~2800 codepoints
   * ≈ 5-15s, the bug this signature change fixes).
   *
   * Codepoints are bucketed by covering subset typeface via `getCoveringFont`,
   * matching the multi-subset routing used by the full-bake path.
   */
  tryAppendNewCodepoints(
    entry: RegisteredFont,
    font: BitmapFont,
    newCodepoints: ReadonlySet<number>,
  ): Promise<boolean>;
}

/**
 * Wires the SDF generation pipeline to fontRegistry events: when a font binary
 * lands, scan the doc for glyphs that font's runs use, queue worker SDF
 * generation per registered subset typeface, then build + install the
 * combined BitmapFont covering every doc codepoint for the slot.
 *
 * Caller wires `prewarm.onFontRegistered` to fontRegistry's `onFontRegistered`
 * listener at app boot AND to the per-doc text-mutation re-bake observer
 * (so typed-new-character edits trigger a fresh bake with the updated
 * codepoint set).
 */
export function createSdfPrewarm(opts: CreateSdfPrewarmOpts): SdfPrewarm {
  // Register the bitmap font store as the module-level active store so the
  // stroke pipeline in TextShape can look up glyph paths without us having
  // to extend `EngineContext` with a text-specific field. Production wires
  // a real store here; tests that omit it leave the active slot untouched
  // (each test that needs stroke wiring sets its own store directly).
  if (opts.bitmapFontStore) {
    setActiveFontStore(opts.bitmapFontStore);
  }
  // Coalesce concurrent bakes of the SAME font binary (keyed by entry.hash,
  // the binary's SHA-256). During initial load BOTH the font-registration
  // listener AND the reBakeObserver call onFontRegistered for a tuple's
  // canonical entry; without this they race and bake the same hundreds of
  // glyphs twice (the 2nd append commits 0 glyphs — pure wasted worker time
  // that also clogs the per-worker serial queue, so a small subset queued
  // behind it waits hundreds of ms). Keyed by hash (not by tuple) so DIFFERENT
  // subsets of one family — different binaries — still bake in PARALLEL across
  // the pool; only same-binary re-triggers coalesce.
  const inFlightBakes = new Map<string, Promise<void>>();

  const bakeFont = async (entry: RegisteredFont): Promise<void> => {
    const t0 = performance.now();
    const byTypeface = await opts.scanUsedGlyphsFor(entry);
    if (byTypeface.size === 0) return;

    // Skip codepoints the tuple's BitmapFont already has. With the in-flight
    // coalescing above, a re-trigger that arrives AFTER an earlier bake
    // committed filters down to the genuinely-new codepoints — or to nothing,
    // skipping a wasted worker bake entirely (e.g. a re-registration of an
    // already-baked subset). Different subsets of one family don't collide:
    // the combined tuple font holds only previously-baked subsets' glyphs, so
    // a fresh subset's codepoints all survive the filter.
    const dedupKey = msdfBitmapCacheKeyFromFamily(
      msdfBitmapFontFamily(entry.family, entry.weight, entry.italic),
    );
    const priorChars = Cache.has(dedupKey)
      ? ((Cache.get(dedupKey) as BitmapFont | undefined)?.chars as
          | Record<string, unknown>
          | undefined)
      : undefined;
    if (priorChars) {
      for (const [tf, cpMap] of [...byTypeface]) {
        for (const cp of [...cpMap.keys()]) {
          if (String.fromCodePoint(cp) in priorChars) cpMap.delete(cp);
        }
        if (cpMap.size === 0) byTypeface.delete(tf);
      }
      if (byTypeface.size === 0) return;
    }

      // One worker call per typeface — independent bakes, parallel awaits.
      // Each call gets ONLY the codepoints its TTF actually covers, so
      // glyph IDs from `shapeCodepointsToGlyphs` resolve correctly against
      // the matching `fontBuffer`. Buckets with zero codepoints are
      // pre-filtered in the extractor; we defensively skip empties here
      // too.
      const bakes = await Promise.all(
        [...byTypeface.entries()]
          .filter(([, cpToGlyph]) => cpToGlyph.size > 0)
          .map(async ([typefaceEntry, cpToGlyph]) => {
            const codepoints: number[] = [];
            const glyphIds: number[] = [];
            for (const [cp, gid] of cpToGlyph) {
              codepoints.push(cp);
              glyphIds.push(gid);
            }
            const response = await opts.workerHost.generate({
              // The SHA-256 buffer hash is the worker's font-cache key. The
              // hash alone is correct: msdfgen ignores axes (it bakes the
              // font's default configuration), so the same buffer always
              // produces the same bake regardless of `axes`. Axes will need
              // to join the key only once msdfgen gains real axis support.
              fontKey: typefaceEntry.hash,
              fontBuffer: typefaceEntry.buffer.slice(0), // copy — worker will transfer
              glyphIds,
              // Codepoints parallel to glyphIds — the worker bakes via
              // msdfgen-wasm which takes Unicode codepoints (FreeType
              // resolves the cmap internally), not font-specific glyph IDs.
              codepoints,
              // Forward whatever axes the bootstrap stamped on this slot.
              // Empty `{}` for static / single-weight binaries; per-(family,
              // weight, italic) pairs that share one variable-TTF buffer
              // carry their own axis vector. msdfgen-wasm does NOT yet honor
              // axes (it bakes at the font's default configuration); the
              // field is preserved here so callers can still identify each
              // tuple's source TTF and so axis-aware bakers can plug in
              // later without re-threading the pipeline.
              axes: typefaceEntry.defaultAxes ?? {},
              sdfSize: opts.sdfSize,
              pxRange: opts.pxRange,
            });
            return {
              typefaceEntry,
              codepoints,
              response,
            };
          }),
      );
      if (bakes.length === 0) return;

      // Font-level metrics: every subset of one (family, weight, italic)
      // tuple comes from the same upstream OFL family, so their hhea
      // ascender/descender/lineGap should be identical. We pick from the
      // first bake; the prior architecture's assumption (one bake = one
      // font, one set of metrics) holds.
      const first = bakes[0]!;
      const slices: BakeSlice[] = bakes.map((bake) => ({
        codepoints: bake.codepoints,
        glyphIds: bake.response.glyphIds,
        metrics: bake.response.metrics,
        offsets: bake.response.offsets,
        sdfBitmaps: bake.response.sdfBitmaps,
        glyphPathsSvg: bake.response.glyphPathsSvg,
      }));

      // Existing-font fast path: when a BitmapFont is already in PIXI Cache
      // for the slot (static atlas bootstrap, or a prior bake), extend it
      // via `appendGlyphsToFont` instead of building a fresh one and
      // clobbering the previous. Clobber-mode loses every glyph in the old
      // atlas that isn't in `slices` — for the static-Inter case that's the
      // entire bundled Basic-Latin coverage. We look up the atlasState by
      // (family, weight, italic) rather than by entry hash because a subset
      // arrival uses a different TTF buffer (and thus a different hash) but
      // shares the same BitmapFont in PIXI Cache as the canonical entry.
      const bitmapFontFamily = msdfBitmapFontFamily(entry.family, entry.weight, entry.italic);
      const cacheKey = msdfBitmapCacheKeyFromFamily(bitmapFontFamily);
      const existingFont = opts.bitmapFontStore && Cache.has(cacheKey)
        ? (Cache.get(cacheKey) as BitmapFont | undefined)
        : undefined;
      let sharedAtlasState = opts.bitmapFontStore
        ? opts.bitmapFontStore.findAtlasStateByFamily(entry.family, entry.weight, entry.italic)
        : null;
      // Defensive clobber-guard: if a BitmapFont is in PixiJS's Cache but no
      // atlasState lives in the store (a static atlas registered before the
      // store was wired, or a regression in the seed path), DO NOT fall
      // through to buildDynamicFont — that would destroy + replace the
      // existing font, losing every bundled glyph. Auto-seed an atlasState
      // pointing past the existing page(s) and route through the append
      // path instead.
      if (opts.bitmapFontStore && existingFont && !sharedAtlasState) {
        console.warn(
          '[sdfPrewarm] existing BitmapFont found in Cache but no atlasState committed — auto-seeding to avoid clobbering bundled glyphs',
          { family: entry.family, weight: entry.weight, italic: entry.italic, cacheKey },
        );
        seedStaticAtlasAtlasState({
          store: opts.bitmapFontStore,
          fontStoreKey: fontStoreKeyFor(entry),
          bitmapFontFamily,
        });
        sharedAtlasState = opts.bitmapFontStore.findAtlasStateByFamily(
          entry.family,
          entry.weight,
          entry.italic,
        );
      }
      if (existingFont && sharedAtlasState) {
        for (const slice of slices) {
          const ok = appendGlyphsToFont(
            existingFont,
            sharedAtlasState.allocator,
            slice,
            sharedAtlasState.pageWidth,
            sharedAtlasState.pageHeight,
          );
          if (!ok) {
            // Defensive — `appendGlyphsToFont` now grows `font.pages` rather
            // than bailing on page overflow. The remaining false return is
            // a structural mismatch (missing page texture), so falling
            // through to a full rebuild would clobber the existing glyphs.
            // Better to log and skip than to lose state.
            console.warn(
              '[sdfPrewarm] appendGlyphsToFont returned false for existing font; skipping rebuild to preserve current atlas',
              { family: entry.family, weight: entry.weight, italic: entry.italic },
            );
            return;
          }
        }
        // Merge appended glyph paths into the fontStore under the CANONICAL
        // key so `lookupGlyphPaths` (which reads via the canonical entry's
        // hash) can resolve outlines for the appended codepoints. Without
        // this, strokes on subset-arrival glyphs (e.g. Polish ąęś via the
        // latin-ext binary) silently fail because the static atlas seed
        // committed an EMPTY path map under the canonical key and the
        // append path never grew it. Mirror of the `tryAppendNewCodepoints`
        // path-merge — kept here too because subset arrivals route through
        // `onFontRegistered`, not the rebake observer.
        //
        // `sharedAtlasState` being truthy implies `opts.bitmapFontStore` is
        // defined (its only producer was the `findAtlasStateByFamily` call
        // above which itself required the store). Hoist into a local so
        // TypeScript narrows.
        const fontStoreForPaths = opts.bitmapFontStore;
        if (fontStoreForPaths) {
          const pathsKey = pathsStoreKeyFor(entry);
          const existingPaths = fontStoreForPaths.getPaths(pathsKey);
          const mergedPaths = new Map<number, string>(existingPaths ?? new Map());
          for (const slice of slices) {
            for (let i = 0; i < slice.codepoints.length; i++) {
              const cp = slice.codepoints[i]!;
              const svg = slice.glyphPathsSvg[i] ?? '';
              if (svg.length === 0) continue; // skip whitespace / .notdef
              if (!mergedPaths.has(cp)) mergedPaths.set(cp, svg);
            }
          }
          fontStoreForPaths.setPaths(
            pathsKey,
            mergedPaths,
            fontStoreForPaths.getUpem(pathsKey) ?? first.response.fontMetrics.upem,
          );
        }
        notifyMsdfUpdated(entry.family, entry.weight, entry.italic);
        console.log('[sdf-perf] prewarm.onFontRegistered', {
          ms: Math.round(performance.now() - t0),
          family: entry.family,
          subsetTag: entry.subsetTag,
        });
        return;
      }

      // Dynamic page sizing — fit the atlas to the actual glyph count
      // instead of always allocating a 2048×2048 (16MB) page. Typical
      // doc uses 100-300 unique codepoints; a hardcoded 2048 page would
      // leave >90% of the texture as unused padding pixels we still pay
      // 16MB GPU for. We pack into the SMALLEST power-of-two square that
      // fits every glyph + one row of headroom, then cap at 2048 (the
      // single-page ceiling — multi-page is a future follow-up).
      const totalGlyphs = slices.reduce((n, s) => n + s.glyphIds.length, 0);
      const pageSize = computeAtlasPageSize(totalGlyphs, opts.sdfSize);

      opts.buildDynamicFont({
        fontFamily: msdfBitmapFontFamily(entry.family, entry.weight, entry.italic),
        slices,
        sdfSize: opts.sdfSize,
        pxRange: opts.pxRange,
        // Font-level metrics arrive from the worker (derived from HarfBuzz's
        // hExtents — ascender/descender/lineGap). Used by PixiJS BitmapText
        // for line-to-line cadence and baseline positioning; placeholder
        // values cause text to render below the frame.
        lineHeight: first.response.fontMetrics.lineHeight,
        fontSize: first.response.fontMetrics.fontSize,
        baseLineOffset: first.response.fontMetrics.baseLineOffset,
        // Pass upem through so the builder can register it in the font
        // store. Stroke renderer reads it back via `getUpem()` to scale
        // glyph outlines correctly for fonts with non-2048 upem.
        upem: first.response.fontMetrics.upem,
        pageWidth: pageSize,
        pageHeight: pageSize,
        // Thread the bitmap font store + key so the builder commits each
        // slice's glyph paths alongside the BitmapFont under the same
        // (fontHash, weight, italic, axesKey) entry. Both fields land
        // atomically — eviction drops font + paths together. When the
        // store isn't supplied (fill-only mode), the builder simply skips
        // the path-commit step.
        fontStore: opts.bitmapFontStore,
        fontStoreKey: opts.bitmapFontStore
          ? fontStoreKeyFor(entry)
          : undefined,
      });
      console.log('[sdf-perf] prewarm.onFontRegistered', {
        ms: Math.round(performance.now() - t0),
        family: entry.family,
        subsetTag: entry.subsetTag,
      });
  };

  return {
    onFontRegistered(entry) {
      // Share an in-flight bake for the same binary instead of starting a
      // duplicate (see inFlightBakes). Self-cleans on settle; the identity
      // guard avoids deleting a newer entry that replaced this one.
      const inflight = inFlightBakes.get(entry.hash);
      if (inflight) return inflight;
      const work = bakeFont(entry);
      inFlightBakes.set(entry.hash, work);
      void work.finally(() => {
        if (inFlightBakes.get(entry.hash) === work) inFlightBakes.delete(entry.hash);
      });
      return work;
    },

    async tryAppendNewCodepoints(entry, font, newCodepoints) {
      const t0 = performance.now();
      // Need the per-slot atlas state to know where to place new glyphs
      // and which page dimensions to blit into. No state ↔ paths-only
      // entry that was never turned into a font ↔ caller falls back to
      // full rebake.
      const store = opts.bitmapFontStore;
      if (!store) {
        return false;
      }
      // Look up atlasState by canonical (family, weight, italic) tuple — a
      // subset arrival has a different fontHash than the canonical entry
      // but both contribute to the SAME BitmapFont in PIXI Cache, so we
      // want the same allocator for both. `findAtlasStateByFamily` falls
      // through to the canonical entry's atlasState when this call comes
      // from a subset re-bake trigger.
      const atlasState =
        store.getAtlasState(fontStoreKeyFor(entry))
        ?? store.findAtlasStateByFamily(entry.family, entry.weight, entry.italic);
      if (!atlasState) {
        return false;
      }

      if (newCodepoints.size === 0) {
        return true;
      }

      // Bucket the supplied codepoints by covering subset typeface. Per-
      // typeface bucketing preserves the subset → TTF → glyphId mapping —
      // a flat bake would resolve glyph IDs against the wrong TTF and
      // produce `.notdef` tiles.
      //
      // Falls back to `entry` itself when no subset covers a codepoint
      // (the canonical case: bundled TTF whose cmap covers everything
      // natively). `font.nominalGlyph(cp)` returns undefined / 0 for
      // codepoints the typeface doesn't have — we drop those silently;
      // they will render as `.notdef` on canvas, signalling the font
      // genuinely doesn't have the glyph.
      const chars = font.chars as Record<string, unknown>;
      const newByTypeface: ExtractedGlyphsByTypeface = new Map();
      for (const cp of newCodepoints) {
        // Defense in depth: if a stale caller passes a cp already in font,
        // skip it. The observer already filtered, so this is rare.
        if (String.fromCodePoint(cp) in chars) continue;
        const covering = getCoveringFont(entry.family, entry.weight, entry.italic, cp) ?? entry;
        const gid = covering.font.nominalGlyph(cp);
        if (gid === undefined || gid === 0) continue;
        let bucket = newByTypeface.get(covering);
        if (!bucket) {
          bucket = new Map<number, number>();
          newByTypeface.set(covering, bucket);
        }
        bucket.set(cp, gid);
      }
      if (newByTypeface.size === 0) {
        // Everything filtered out (already covered, or no typeface has the
        // glyph). It's a SUCCESS — nothing to do.
        return true;
      }

      // One worker call per typeface for JUST the new codepoints. Cost
      // scales with the new glyph count (typically 1-3 per keystroke),
      // not the full doc coverage.
      const bakes = await Promise.all(
        [...newByTypeface.entries()].map(async ([typefaceEntry, cpToGlyph]) => {
          const codepoints: number[] = [];
          const glyphIds: number[] = [];
          for (const [cp, gid] of cpToGlyph) {
            codepoints.push(cp);
            glyphIds.push(gid);
          }
          const response = await opts.workerHost.generate({
            // SHA-256 buffer hash is the worker's font-cache key — see the
            // onFontRegistered call site for why axes aren't part of it yet.
            fontKey: typefaceEntry.hash,
            fontBuffer: typefaceEntry.buffer.slice(0),
            glyphIds,
            codepoints,
            axes: typefaceEntry.defaultAxes ?? {},
            sdfSize: opts.sdfSize,
            pxRange: opts.pxRange,
          });
          return { codepoints, response };
        }),
      );

      // Try to fit each bake's glyphs into the existing atlas via
      // appendGlyphsToFont. If ANY slice reports overflow (return false),
      // the caller falls back to a full rebuild — partial appends would
      // leave the font in an inconsistent state where some new codepoints
      // are in the chars dict and others aren't.
      for (const bake of bakes) {
        const ok = appendGlyphsToFont(
          font,
          atlasState.allocator,
          {
            codepoints: bake.codepoints,
            glyphIds: bake.response.glyphIds,
            metrics: bake.response.metrics,
            offsets: bake.response.offsets,
            sdfBitmaps: bake.response.sdfBitmaps,
            glyphPathsSvg: bake.response.glyphPathsSvg,
          },
          atlasState.pageWidth,
          atlasState.pageHeight,
        );
        if (!ok) return false;
      }
      // Merge each bake's glyph paths into the fontStore so the stroke
      // pipeline (`lookupGlyphPaths` → `fontStore.getPaths`) can resolve
      // outlines for the newly-appended codepoints. Without this, strokes
      // on any character added via `tryAppendNewCodepoints` silently fail
      // (the stroke graphics path skips runs with no path data). Merge
      // INTO the existing Map rather than replacing — preserves any prior
      // paths committed by `buildDynamicBitmapFont` or `seedStaticAtlasAtlasState`.
      //
      // Use the CANONICAL key (`pathsStoreKeyFor`) — `lookupGlyphPaths`
      // queries via the canonical entry's hash, so commits must land in
      // the same slot. `sdfReBakeObserver`'s canonical-first sort already
      // passes a canonical `entry` here in production, but keying via
      // canonical hash is defense-in-depth against future refactors that
      // might re-route subset entries through this path.
      const pathsKey = pathsStoreKeyFor(entry);
      const existingPaths = store.getPaths(pathsKey);
      const mergedPaths = new Map<number, string>(existingPaths ?? new Map());
      for (const bake of bakes) {
        for (let i = 0; i < bake.codepoints.length; i++) {
          const cp = bake.codepoints[i]!;
          const svg = bake.response.glyphPathsSvg[i] ?? '';
          if (svg.length === 0) continue; // skip whitespace / .notdef
          if (!mergedPaths.has(cp)) mergedPaths.set(cp, svg);
        }
      }
      // Fall back to the bake's reported upem when the slot has none —
      // a static-seeded Inter slot commits paths with `upem: undefined`,
      // so the FIRST typed-new-codepoint append (which routes here, the
      // common case) must supply upem or the stroke renderer scales
      // appended-glyph outlines at the wrong physical size. Mirror of the
      // `onFontRegistered` append branch's `?? first.response.fontMetrics.upem`.
      store.setPaths(
        pathsKey,
        mergedPaths,
        store.getUpem(pathsKey) ?? bakes[0]?.response.fontMetrics.upem,
      );
      // Atlas was extended in place but PixiJS BitmapText instances built
      // BEFORE the append have already cached their layout — they will
      // paint the new chars as blank `.notdef` until something repaints.
      // Re-fire the MSDF-registered listeners so the engine's
      // `markDirty` runs and every TextShape's next `onUpdate` rebuilds
      // its BitmapText off the now-extended `font.chars`. Without this,
      // typing a new character into an already-baked font would render
      // blank until the user typed ANOTHER mutation that happened to
      // dirty the scene.
      notifyMsdfUpdated(entry.family, entry.weight, entry.italic);
      console.log('[sdf-perf] prewarm.append', {
        ms: Math.round(performance.now() - t0),
        family: entry.family,
        subsetTag: entry.subsetTag,
      });
      return true;
    },
  };
}

function fontStoreKeyFor(entry: RegisteredFont) {
  return {
    family: entry.family,
    fontHash: entry.hash,
    weight: entry.weight,
    italic: entry.italic,
    axesKey: '',
  };
}

/**
 * Path-commit key for a registered entry. Strokes look up paths via
 * `lookupGlyphPaths` (textShape.ts) using `getRegistered(family, weight,
 * italic).hash` — i.e. the CANONICAL entry's hash. If we commit paths
 * under a subset entry's hash, the lookup misses and strokes silently
 * fail for any glyph the subset contributed.
 *
 * Resolve the canonical entry's hash here so commits land in the slot
 * the lookup queries. Falls back to the entry's own hash when no
 * canonical is registered (single-binary case) so the function never
 * returns null.
 */
function pathsStoreKeyFor(entry: RegisteredFont) {
  const canonical = getRegistered(entry.family, entry.weight, entry.italic);
  return {
    family: entry.family,
    fontHash: canonical?.hash ?? entry.hash,
    weight: entry.weight,
    italic: entry.italic,
    axesKey: '',
  };
}

/**
 * The smallest power-of-two square page that fits `glyphCount` cells of
 * size `sdfSize × sdfSize`, capped at 2048 (the per-page ceiling). Glyph
 * counts beyond what one 2048 page holds aren't rejected — they spill to
 * additional pages: `buildDynamicBitmapFont` + `appendGlyphsToFont` grow
 * `font.pages`/`pageBytes` via the atlas allocator, so a large eager bake
 * (e.g. a ~2857-glyph Inter coverage) legitimately lands across ~3 pages.
 * This function only sizes the FIRST page; the builder handles overflow.
 * One row of headroom is added before rounding so a doc that gains a few
 * codepoints can land in the existing page without forcing a full re-bake
 * against a larger texture.
 *
 * Memory shape with this packing (RGBA8 = 4 bytes/pixel):
 *
 *   ≤    49 glyphs (7×7  grid at 64px) →  448×448 page →  ~0.8MB GPU
 *   ≤   100 glyphs (10×10 grid)        →  640×640      →  ~1.6MB
 *   ≤   256 glyphs (16×16 grid)        → 1024×1024     →  ~4.0MB
 *   ≤   625 glyphs (25×25 grid)        → 1600×1600     →  ~10MB
 *   ≤  1024 glyphs (32×32 grid)        → 2048×2048     →  ~16MB  (cap)
 *
 * Compare to the previous hardcoded 2048 = 16MB for ANY glyph count. A
 * typical doc with ~200 codepoints (latin + a handful of latin-ext)
 * now allocates ~1.6-4MB instead of 16MB — a 4-10× reduction with
 * ZERO quality cost (the SDF resolution per glyph is unchanged; we
 * just stop padding the atlas with empty rows we never sample from).
 */
function computeAtlasPageSize(glyphCount: number, sdfSize: number): number {
  if (glyphCount === 0) return sdfSize;
  // +1 row of headroom so a small expansion (latin-ext arriving) fits
  // without bumping to the next power-of-two.
  const cellsPerRow = Math.ceil(Math.sqrt(glyphCount));
  const rawSize = (cellsPerRow + 1) * sdfSize;
  // Round up to the next power of two so PixiJS / WebGL stay on their
  // happy path for power-of-two textures (mipmap support, smaller
  // sampler state). Cap at 2048 — the per-page ceiling; the builder
  // spills any remainder onto additional pages.
  let size = 1;
  while (size < rawSize) size *= 2;
  return Math.min(size, 2048);
}
