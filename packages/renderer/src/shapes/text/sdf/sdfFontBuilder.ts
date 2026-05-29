import { BitmapFont, BufferImageSource, Cache, Rectangle, Texture, groupD8 } from 'pixi.js';
import { registerMsdfFont } from '../msdf';
import { msdfBitmapCacheKeyFromFamily, parseMsdfBitmapFontFamily } from '../keys';
import type { SdfGlyphMetrics } from './workerMessages';
import {
  DESTROY_AFTER_REPLACE_MS,
  type SdfBitmapFontStore,
  type SdfFontKey,
} from './sdfBitmapFontStore';
import { AtlasPageAllocator, type AtlasCellRect } from './atlasPageAllocator';

/**
 * One bake slice — the per-typeface output of ONE SDF worker call. Multi-
 * subset families (e.g. Roboto's `latin` canonical plus `latin-ext` /
 * `cyrillic` subsets each registered as a distinct typeface) produce one
 * slice per subset; the builder concatenates their tiles into a single
 * BitmapFont so PixiJS BitmapText resolves every doc codepoint via the
 * same chars dict regardless of which subset's TTF the glyph came from.
 *
 * Per-glyph parallel arrays use the same shape the SDF worker returns
 * (`codepoints[i]` ↔ `glyphIds[i]` ↔ `metrics[i]` ↔ `offsets[i]` index
 * into `sdfBitmaps`). When two slices both contain the same codepoint
 * (rare — only happens if subset unicode-ranges overlap), the EARLIER
 * slice wins.
 *
 * `metrics[i].width` and `metrics[i].height` are the VARIABLE per-glyph
 * bitmap dimensions returned by msdfgen-wasm (not fixed sdfSize²). Bytes
 * at `offsets[i]` are RGBA8 (4 bytes/pixel), not RGB — msdfgen-wasm
 * outputs alpha=255 directly.
 */
export interface BakeSlice {
  codepoints: readonly number[];
  glyphIds: readonly number[];
  metrics: readonly SdfGlyphMetrics[];
  /** Byte offsets into `sdfBitmaps` for each glyph (length === glyphIds.length). */
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  /**
   * SVG path string per glyph, parallel to `glyphIds`. Empty string for
   * `.notdef` / whitespace glyphs (no outline to stroke). Threaded into
   * `fontStore.setPaths` (when supplied) keyed by `fontStoreKey` + the
   * slice's `codepoints[i]`.
   */
  glyphPathsSvg: readonly string[];
}

export interface BuildDynamicBitmapFontInput {
  /** PixiJS BitmapFont fontFamily — caller-controlled, used for BitmapText lookup. */
  fontFamily: string;
  /**
   * One or more bake slices — combined into a single BitmapFont. Multi-
   * subset families pass multiple slices (one per registered subset
   * typeface); single-subset families pass exactly one.
   */
  slices: readonly BakeSlice[];
  sdfSize: number;
  pxRange: number;
  /** Font-level metrics from the source font's head/hhea tables. */
  lineHeight: number;
  fontSize: number;
  baseLineOffset: number;
  /**
   * Font's units-per-em (Inter/Roboto = 2048, Pacifico = 1000, …). Threaded
   * into the optional `fontStore` so the stroke renderer can scale glyph
   * outlines correctly per font. Inferred from the SDF worker response.
   */
  upem: number;
  pageWidth: number;
  pageHeight: number;
  /**
   * Optional store to populate with each slice's `glyphPathsSvg` via
   * `setPaths()`. When present, every glyph's path is stored under
   * `(fontStoreKey, codepoints[i])`. Used by the stroke render path to
   * look up vector outlines without re-running the worker. Pass the same
   * store instance the caller uses for `set(key, font)` so font + paths
   * stay coupled (atomic eviction).
   */
  fontStore?: SdfBitmapFontStore;
  fontStoreKey?: SdfFontKey;
}

export interface BuildDynamicBitmapFontResult {
  font: BitmapFont;
  /**
   * First-page texture for convenience (back-compat with the single-page
   * builder). Multi-page atlases also expose the full list via
   * `font.pages[i].texture`; this slot mirrors `font.pages[0].texture`.
   */
  texture: Texture;
  /**
   * The allocator instance that placed every glyph in this font. Caller can
   * hold on to it and feed it back into `appendGlyphsToFont` to incrementally
   * add new codepoints without rebuilding the atlas. Crucial for the typing-
   * a-new-character path (~5ms incremental vs ~1s full rebake).
   */
  allocator: AtlasPageAllocator;
}

// Mirrors PixiJS's `RawCharData` shape (the data the BitmapFont ctor
// expects), PLUS the optional `texture` field that the runtime chars
// entry needs for paint to fire (`AbstractBitmapTextPipe` guards on
// `charData?.texture`). The initial bake routes through the BitmapFont
// constructor, which builds this field internally; the
// `appendGlyphsToFont` incremental path skips the ctor and so must
// supply it. `kerning` is required by the ctor signature even when
// empty — the SDF worker doesn't emit kerning pairs.
type RawCharEntry = {
  id: number;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  xOffset: number;
  yOffset: number;
  xAdvance: number;
  letter: string;
  kerning: Record<string, number>;
  texture?: Texture;
};

/**
 * Number of bytes per pixel in the worker's output. msdfgen-wasm emits
 * RGBA (4 bytes) with alpha=255 already set, so we can `set()` rows
 * straight into the atlas without an RGB→RGBA expansion loop.
 */
const BYTES_PER_PIXEL = 4;

function newPageBuffer(pageWidth: number, pageHeight: number): Uint8Array {
  return new Uint8Array(pageWidth * pageHeight * BYTES_PER_PIXEL);
}

/**
 * Blit the per-glyph RGBA bytes from the bake slice into the atlas page at
 * the allocated rect. Shared between the initial build and the incremental
 * append path so the row-copy logic only lives in one place.
 */
function blitGlyph(
  pageBytes: Uint8Array,
  pageWidth: number,
  cell: AtlasCellRect,
  sourceBytes: Uint8Array,
  glyphWidth: number,
  glyphHeight: number,
): void {
  for (let row = 0; row < glyphHeight; row++) {
    const srcRowStart = row * glyphWidth * BYTES_PER_PIXEL;
    const dstRowStart = ((cell.y + row) * pageWidth + cell.x) * BYTES_PER_PIXEL;
    pageBytes.set(
      sourceBytes.subarray(srcRowStart, srcRowStart + glyphWidth * BYTES_PER_PIXEL),
      dstRowStart,
    );
  }
}

/**
 * Build the chars-dict entry for a glyph that has NO outline (whitespace,
 * `.notdef`, etc.). PixiJS BitmapText's renderer skips pages/UVs when both
 * width and height are zero — the glyph just contributes `xAdvance` to the
 * line cursor.
 */
function makeZeroExtentChar(cp: number, m: SdfGlyphMetrics): RawCharEntry {
  const letter = String.fromCodePoint(cp);
  return {
    id: cp,
    page: 0,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    xOffset: m.xOffset,
    yOffset: m.yOffset,
    xAdvance: m.xAdvance,
    letter,
    kerning: {},
  };
}

/**
 * Pack the worker's variable-rect SDF bitmaps into one (or more) GPU page
 * textures and assemble a PixiJS BitmapFont, then register it under PixiJS's
 * `Cache` so `new BitmapText({ style: { fontFamily } })` resolves to it (and
 * PixiJS routes the draw through SdfShader because
 * `distanceField.type === 'msdf'`).
 *
 * Registration shape: `Cache.set(msdfBitmapCacheKeyFromFamily(fontFamily), font)`
 * (`${fontFamily}-bitmap` — see shapes/text/keys.ts) — same key
 * shape PixiJS's own `bitmapFontCachePlugin` writes after a successful
 * BitmapFont parse. `BitmapFontManager` has no public "register a pre-built
 * font" API in v8 (its `install(options)` always generates from style); the
 * cache is the documented surface.
 *
 * Page layout: row-based variable-rect packing via `AtlasPageAllocator`,
 * matching the `msdf-bmfont-xml` convention. Glyphs flow left-to-right;
 * the row's height grows to fit the tallest member; when a row would
 * overflow the page bottom, a new page opens. Multi-page atlases are
 * carried as additional textures in `font.pages`.
 */
export function buildDynamicBitmapFont(input: BuildDynamicBitmapFontInput): BuildDynamicBitmapFontResult {
  const { pageWidth, pageHeight, slices } = input;
  if (slices.length === 0) {
    throw new Error('buildDynamicBitmapFont: at least one bake slice is required');
  }
  for (const slice of slices) {
    if (slice.codepoints.length !== slice.glyphIds.length) {
      throw new Error(
        `buildDynamicBitmapFont: slice codepoints/glyphIds length mismatch (${slice.codepoints.length} vs ${slice.glyphIds.length})`,
      );
    }
  }

  const allocator = new AtlasPageAllocator({ pageWidth, pageHeight });
  // Page byte buffers, allocated lazily as the allocator opens new pages.
  const pageBytes: Uint8Array[] = [];
  const chars: Record<string, RawCharEntry> = {};

  for (const slice of slices) {
    // PERF: hoist the typed-array view on `sdfBitmaps` out of the inner
    // per-pixel loop. One view per slice is sufficient — the underlying
    // ArrayBuffer is the same across the inner loops.
    const src = new Uint8Array(slice.sdfBitmaps);
    for (let i = 0; i < slice.glyphIds.length; i++) {
      const cp = slice.codepoints[i]!;
      // Earlier slice wins on overlap — skip if a previous slice already
      // assigned a slot for this codepoint. Rare in practice (subset
      // unicode-ranges are usually disjoint by design).
      const key = String.fromCodePoint(cp);
      if (key in chars) continue;
      const m = slice.metrics[i]!;

      // Zero-extent glyph (whitespace, .notdef): no atlas slot, but the
      // chars dict still needs an entry carrying xAdvance so line layout
      // works for runs containing spaces.
      if (m.width === 0 || m.height === 0) {
        chars[key] = makeZeroExtentChar(cp, m);
        continue;
      }

      const cell = allocator.allocCell(m.width, m.height);
      // Ensure the page buffer for the allocator's chosen page exists.
      while (pageBytes.length <= cell.pageIndex) {
        pageBytes.push(newPageBuffer(pageWidth, pageHeight));
      }

      const sourceOffset = slice.offsets[i]!;
      const glyphByteLength = m.width * m.height * BYTES_PER_PIXEL;
      const sourceBytes = src.subarray(sourceOffset, sourceOffset + glyphByteLength);
      blitGlyph(pageBytes[cell.pageIndex]!, pageWidth, cell, sourceBytes, m.width, m.height);

      // Key by the ACTUAL CHARACTER (not the numeric codepoint as a string).
      // PixiJS BitmapFont's ctor re-derives each entry's `id` via
      // `key.codePointAt(0)` (see BitmapFont.js) and BitmapText shapes input
      // text by looking up `chars[char]` per character. Keying by the numeric
      // string '72' would give `id = '7'.codePointAt(0) = 55` and BitmapText's
      // lookup for 'H' (codepoint 72) would miss → zero-width run, blank
      // paint. The chars dict key is always the actual character string.
      chars[key] = {
        id: cp,
        page: cell.pageIndex,
        x: cell.x,
        y: cell.y,
        width: m.width,
        height: m.height,
        xOffset: m.xOffset,
        yOffset: m.yOffset,
        xAdvance: m.xAdvance,
        letter: key,
        kerning: {},
      };
    }
  }

  // Force at least one page texture even if every glyph in the bake was
  // zero-extent (a doc of only whitespace) — BitmapFont requires the
  // textures array to be non-empty for its internal page registration.
  if (pageBytes.length === 0) {
    pageBytes.push(newPageBuffer(pageWidth, pageHeight));
  }

  const textures: Texture[] = pageBytes.map((bytes) => {
    const source = new BufferImageSource({
      resource: bytes,
      width: pageWidth,
      height: pageHeight,
      format: 'rgba8unorm',
    });
    return new Texture({ source });
  });

  const font = new BitmapFont({
    data: {
      pages: pageBytes.map((_, i) => ({ id: i, file: `sdf-page-${i}.png` })),
      chars,
      fontSize: input.fontSize,
      lineHeight: input.lineHeight,
      baseLineOffset: input.baseLineOffset,
      fontFamily: input.fontFamily,
      distanceField: { type: 'msdf', range: input.pxRange },
    },
    textures,
  });

  // Re-bake support: when a new codepoint shows up or a lazy subset lands,
  // the worker bakes a fresh font and we install it under the SAME cache
  // key. The OLD font is replaced atomically in PixiJS's Cache, but live
  // BitmapText sprites still reference it for one or two frames (until
  // TextShape's onMsdfRegistered → dirty → recompute swaps them). Calling
  // `destroy()` immediately would yank the old font's page textures out
  // from under those sprites, painting them transparent for a frame.
  //
  // Defer through the store's `scheduleDeferredDestroy` so the timer is
  // tracked alongside the store's lifetime — without it, a workspace
  // close mid-defer would let the timer fire against destroyed pages.
  // The store dedups against the same font reference, so the matching
  // `sdfBitmapFontStore.set(key, font)` deferred destroy (if any) is a
  // no-op when this builder already scheduled the same font.
  const cacheKey = msdfBitmapCacheKeyFromFamily(input.fontFamily);
  const oldFont = Cache.has(cacheKey) ? (Cache.get(cacheKey) as BitmapFont | undefined) : undefined;
  if (oldFont) {
    Cache.remove(cacheKey);
  }
  Cache.set(cacheKey, font);
  if (oldFont && oldFont !== font && input.fontStore) {
    input.fontStore.scheduleDeferredDestroy(oldFont);
  } else if (oldFont && oldFont !== font) {
    // No store wired — synchronous-with-defer fallback. Untracked timer:
    // ok because callers that go through this path don't tear the engine
    // down within the 500ms window (test fixtures + legacy callers).
    setTimeout(() => {
      try {
        oldFont.destroy();
      } catch {
        // Already destroyed by another path — swallow.
      }
    }, DESTROY_AFTER_REPLACE_MS);
  }
  const parsed = parseMsdfBitmapFontFamily(input.fontFamily);
  registerMsdfFont({
    family: parsed.family,
    weight: parsed.weight,
    italic: parsed.italic,
    bitmapFontFamily: input.fontFamily,
  });

  // Populate the font store's glyph-path map alongside the BitmapFont so
  // the stroke renderer can look up vector outlines without re-running the
  // worker. Paths are stored separately from the atlas because the stroke
  // path is on a different render route (PIXI.Graphics) than the fill
  // path (BitmapText) — sharing the same store key keeps font + paths
  // evicting atomically.
  if (input.fontStore && input.fontStoreKey) {
    const pathMap = new Map<number, string>();
    for (const slice of input.slices) {
      for (let i = 0; i < slice.codepoints.length; i++) {
        const cp = slice.codepoints[i]!;
        const svg = slice.glyphPathsSvg[i] ?? '';
        // Skip empty paths (whitespace / .notdef) — stroking them is a no-op.
        if (svg.length === 0) continue;
        // Earlier slice wins on overlap, matching the chars dict policy in
        // the page-pack loop above.
        if (!pathMap.has(cp)) pathMap.set(cp, svg);
      }
    }
    // Commit upem with the paths so the stroke renderer can scale glyph
    // outlines correctly per font. Otherwise non-2048 fonts (Pacifico,
    // CFF-based fonts) render strokes at the wrong physical size.
    input.fontStore.setPaths(input.fontStoreKey, pathMap, input.upem);
    // Commit the BitmapFont + allocator state under the same key so the
    // observer-driven incremental append path can extend this atlas later
    // without re-baking from scratch. Pass the allocator that produced this
    // font's layout — feeding a fresh allocator to appendGlyphsToFont would
    // clobber the existing cells.
    input.fontStore.set(input.fontStoreKey, font, input.upem, {
      allocator,
      pageWidth,
      pageHeight,
    });
  }

  return { font, texture: textures[0]!, allocator };
}

/**
 * Append new glyphs to an existing BitmapFont's atlas without rebuilding
 * it. Used by sdfReBakeObserver when a user types a new codepoint that's
 * already covered by an existing (family, weight, italic) tuple.
 *
 * Constraint: caller MUST provide the same `AtlasPageAllocator` instance
 * that was used to build the original font, so the cursor state (current
 * row/page) persists across calls — appending into a fresh allocator
 * would clobber the original packing layout.
 *
 * Cost: ~5ms per new codepoint (one allocCell + one row-by-row blit per
 * glyph, then a single `source.update()` to mark the GPU texture dirty)
 * vs ~1s for a full re-bake through the SDF worker.
 *
 * Pages: when the allocator opens a fresh page mid-append (existing page
 * full or the static-atlas seed started us past page 0), we grow the
 * BitmapFont's `pages` array in place — allocate a new RGBA page buffer,
 * wrap it in a BufferImageSource + Texture, and push it. The `pages`
 * field is typed `readonly` in PixiJS but the array itself is a live
 * Array<{texture}> so direct mutation works; PixiJS reads it per char to
 * resolve glyph textures and never caches a snapshot. Returns `true` on
 * successful append (with or without new pages); returns `false` only on
 * unrecoverable defensive failures (missing page texture mid-pass).
 */
export function appendGlyphsToFont(
  font: BitmapFont,
  allocator: AtlasPageAllocator,
  slice: BakeSlice,
  pageWidth: number,
  pageHeight: number,
): boolean {
  if (slice.codepoints.length !== slice.glyphIds.length) {
    throw new Error(
      `appendGlyphsToFont: slice codepoints/glyphIds length mismatch (${slice.codepoints.length} vs ${slice.glyphIds.length})`,
    );
  }

  const chars = font.chars as Record<string, RawCharEntry>;
  // [sdf-debug] Probe #5 — entry into the incremental append blit.
  console.log('[sdf-debug] appendGlyphsToFont.enter', {
    incomingCps: Array.from(slice.codepoints),
    existingCharCount: Object.keys(chars).length,
    pageCountBefore: allocator.pageCount,
  });
  const src = new Uint8Array(slice.sdfBitmaps);

  // Two-pass: pass 1 builds an in-memory plan (cell rects for each new
  // glyph). If the allocator opens new pages during planning, pass 2
  // grows `font.pages` to match before any blit. Speculative allocation
  // (without state save/restore) keeps the inner loop simple — pageCount
  // can only grow, and the planned cells already record the destination
  // pageIndex so the blit pass uses the right target unambiguously.
  type PlanEntry = { cp: number; m: SdfGlyphMetrics; sourceOffset: number; cell: AtlasCellRect };
  const plan: PlanEntry[] = [];
  const zeroExtentNew: Array<{ cp: number; m: SdfGlyphMetrics }> = [];
  const preAllocPages = allocator.pageCount;

  for (let i = 0; i < slice.glyphIds.length; i++) {
    const cp = slice.codepoints[i]!;
    const key = String.fromCodePoint(cp);
    if (key in chars) continue; // already baked — skip
    const m = slice.metrics[i]!;
    if (m.width === 0 || m.height === 0) {
      zeroExtentNew.push({ cp, m });
      continue;
    }
    const cell = allocator.allocCell(m.width, m.height);
    plan.push({ cp, m, sourceOffset: slice.offsets[i]!, cell });
  }

  // Grow `font.pages` in place if the allocator opened new pages while
  // planning. Each new page gets its own buffer + BufferImageSource +
  // Texture so the blit + per-glyph Texture construction below can index
  // into `font.pages` uniformly regardless of which page the glyph
  // landed on. PixiJS's `pages` field is typed readonly but the runtime
  // array is mutable; the renderer reads it per-glyph via
  // `charData.texture`, so a fresh push is picked up immediately.
  // Grow `font.pages` so it covers EVERY page the allocator will place glyphs
  // on. Critically this compares against the FONT's current page count, not
  // the allocator's pre-append count: `seedStaticAtlasAtlasState` hands us an
  // allocator that already `seekToNextPage`'d past the bundled static page 0,
  // so `allocator.pageCount` (2) exceeds `font.pages.length` (1) BEFORE this
  // call opens anything. A small append that fits on the seeded page 1 opens
  // no NEW allocator page, so the old `postAllocPages > preAllocPages` check
  // skipped the grow and the blit hit a missing `font.pages[1]` → `return
  // false` → slow full-rebake fallback (the first append into a bundled static
  // atlas was silently broken). Growing to `allocator.pageCount` whenever the
  // font has fewer pages closes that gap and stays a no-op for in-sync fonts.
  const postAllocPages = allocator.pageCount;
  // `font.pages` is declared readonly in the typings but the array itself is
  // plain; cast for the mutating push.
  const livePages = font.pages as Array<{ texture: Texture }>;
  if (postAllocPages > livePages.length) {
    // [sdf-debug] Probe #6c — append grew the atlas onto a new page(s).
    console.log('[sdf-debug] appendGlyphsToFont.growPages', {
      preAllocPages,
      postAllocPages,
      fontPagesBefore: livePages.length,
      plannedGlyphs: plan.length,
    });
    while (livePages.length < postAllocPages) {
      const bytes = newPageBuffer(pageWidth, pageHeight);
      const source = new BufferImageSource({
        resource: bytes,
        width: pageWidth,
        height: pageHeight,
        format: 'rgba8unorm',
      });
      const texture = new Texture({ source });
      livePages.push({ texture });
    }
  }

  // Pass 2: blit + extend chars dict + mark each touched page texture dirty.
  //
  // IMPORTANT: PixiJS BitmapFont's constructor transforms the raw
  // `{ x, y, width, height, page, letter, ... }` shape into a runtime shape
  // `{ id, xOffset, yOffset, xAdvance, kerning, texture }` — where `texture`
  // is a sub-`Texture` of the page source with the correct `frame` /
  // `orig` / `rotate`. The renderer pipe (`AbstractBitmapTextPipe`) reads
  // `charData?.texture` per glyph and silently skips painting when it's
  // missing. The initial bake goes through the constructor so this is set
  // up automatically; the incremental-append path skips the constructor
  // and so must construct the per-glyph `Texture` itself — otherwise
  // appended chars layout correctly (cursor advances via `xAdvance`) but
  // never paint (canonical pattern: `BitmapFont.mjs:24-35` + sequel
  // `DynamicBitmapFont.mjs:123-150` in pixi.js@8.x).
  const dirtyPages = new Set<number>();
  for (const entry of plan) {
    const pageTexture = font.pages[entry.cell.pageIndex]?.texture;
    if (!pageTexture) {
      // Defensive — the page-growth loop above ensures `font.pages` covers
      // every planned pageIndex. If we still miss, abort rather than blit
      // into a wrong (or freshly-evicted) source.
      return false;
    }
    const source = pageTexture.source as BufferImageSource;
    const resource = source.resource as Uint8Array;
    const glyphByteLength = entry.m.width * entry.m.height * BYTES_PER_PIXEL;
    const sourceBytes = src.subarray(entry.sourceOffset, entry.sourceOffset + glyphByteLength);
    blitGlyph(resource, pageWidth, entry.cell, sourceBytes, entry.m.width, entry.m.height);

    // Build the per-glyph sub-`Texture` matching the shape PixiJS's own
    // BitmapFont ctor produces — `frame` is the rect inside the source
    // (post-rotation transform), `orig` is the un-rotated logical size.
    const frame = groupD8.transformRectCoords(
      new Rectangle(entry.cell.x, entry.cell.y, entry.m.width, entry.m.height),
      pageTexture.frame,
      pageTexture.rotate ?? 0,
      new Rectangle(),
    );
    const glyphTexture = new Texture({
      source,
      frame,
      orig: new Rectangle(0, 0, entry.m.width, entry.m.height),
      rotate: pageTexture.rotate ?? 0,
    });

    const key = String.fromCodePoint(entry.cp);
    chars[key] = {
      id: entry.cp,
      page: entry.cell.pageIndex,
      x: entry.cell.x,
      y: entry.cell.y,
      width: entry.m.width,
      height: entry.m.height,
      xOffset: entry.m.xOffset,
      yOffset: entry.m.yOffset,
      xAdvance: entry.m.xAdvance,
      letter: key,
      kerning: {},
      texture: glyphTexture,
    };
    dirtyPages.add(entry.cell.pageIndex);
  }
  // Zero-extent additions don't touch the GPU atlas but still need a
  // chars entry so PixiJS BitmapText advances the line cursor.
  for (const { cp, m } of zeroExtentNew) {
    chars[String.fromCodePoint(cp)] = makeZeroExtentChar(cp, m);
  }
  // One update() per touched page — re-uploads only the affected
  // textures (PixiJS's BufferImageSource doesn't currently support
  // partial sub-rect uploads through the public API; this is the
  // documented surface).
  for (const pageIndex of dirtyPages) {
    const source = font.pages[pageIndex]?.texture.source as BufferImageSource | undefined;
    source?.update();
  }
  // [sdf-debug] Probe #6b — append succeeded.
  console.log('[sdf-debug] appendGlyphsToFont.success', {
    blittedGlyphs: plan.length,
    zeroExtentAdded: zeroExtentNew.length,
    dirtyPages: Array.from(dirtyPages),
    existingCharCountAfter: Object.keys(chars).length,
  });
  return true;
}
