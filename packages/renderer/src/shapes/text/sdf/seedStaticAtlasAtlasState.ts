/**
 * Bridge a static-MSDF-atlas BitmapFont (loaded via `registerStaticMsdfAtlas`)
 * into the dynamic SDF append pipeline by seeding the bitmap font store with
 * an allocator that skips over the externally-built page 0.
 *
 * Without this, `sdfPrewarm.tryAppendNewCodepoints` finds no atlasState in
 * the store, bails to `prewarm.onFontRegistered` which rebuilds the
 * BitmapFont from scratch — clobbering the static atlas's glyphs because
 * the rebuild only contains the doc's currently-typed codepoints. The user
 * sees the bundled Latin chars vanish the moment they type one non-Latin
 * codepoint.
 *
 * Seeding strategy: the static page 0 is "owned" by the externally-built
 * BitmapFont (we can't replicate its packing layout into our allocator).
 * Construct a fresh `AtlasPageAllocator` at the same page dimensions, then
 * call `seekToNextPage()` so its first `allocCell` lands on page 1.
 * `appendGlyphsToFont` grows `font.pages` to match when the allocator opens
 * its new page — Page 1 becomes a fresh runtime-owned atlas page for any
 * newly-typed codepoints, while the static Page 0 stays untouched.
 */
import { Cache, type BitmapFont } from 'pixi.js';
import { msdfBitmapCacheKeyFromFamily } from '../keys';
import type { SdfBitmapFontStore, SdfFontKey } from './sdfBitmapFontStore';
import { AtlasPageAllocator } from './atlasPageAllocator';

export interface SeedStaticAtlasAtlasStateInput {
  store: SdfBitmapFontStore;
  fontStoreKey: SdfFontKey;
  /**
   * The bitmapFontFamily registered with the MSDF registry — used to look
   * up the BitmapFont in PixiJS's Cache so we can read its page dimensions.
   * Caller obtains this via `getMsdfFontFamily(family, weight, italic)`.
   */
  bitmapFontFamily: string;
}

/**
 * Idempotent — when an atlasState is already present for the key, we skip.
 * (The font store's runtime path commits its own atlasState during
 * `buildDynamicBitmapFont`; we never want to clobber that.)
 *
 * Returns `true` when a seed was committed, `false` when we skipped (no
 * font in Cache, atlasState already present, or unreadable page dims).
 */
export function seedStaticAtlasAtlasState(input: SeedStaticAtlasAtlasStateInput): boolean {
  if (input.store.getAtlasState(input.fontStoreKey)) return false;

  const cacheKey = msdfBitmapCacheKeyFromFamily(input.bitmapFontFamily);
  const font = Cache.has(cacheKey) ? (Cache.get(cacheKey) as BitmapFont | undefined) : undefined;
  if (!font) return false;

  const pageTexture = font.pages[0]?.texture;
  const source = pageTexture?.source;
  // Static atlases land via `BufferImageSource` or `ImageSource` depending
  // on PixiJS's loader path — both expose `width`/`height` (and `pixelWidth`
  // / `pixelHeight`) on the source. Prefer `pixelWidth` when present
  // because it bypasses resolution scaling; fall back to `width`.
  const pageWidth = source && (('pixelWidth' in source && (source as { pixelWidth?: number }).pixelWidth) || source.width);
  const pageHeight = source && (('pixelHeight' in source && (source as { pixelHeight?: number }).pixelHeight) || source.height);
  if (!pageWidth || !pageHeight) return false;

  const allocator = new AtlasPageAllocator({ pageWidth, pageHeight });
  // Skip ALL static pages — they're owned by `font.pages[0..N-1]` and
  // already saturated with the externally-built glyph layout we can't
  // reproduce. A fresh allocator sits on page 0; advance once per static
  // page so the first `allocCell` opens page N (the first runtime-owned
  // page), which `appendGlyphsToFont` materializes by pushing a fresh
  // texture onto `font.pages`. Real-script Inter ships a MULTI-PAGE static
  // atlas (~3-4 pages) — seeking only once (the old single-page assumption)
  // would let runtime-appended glyphs clobber static pages 1..N-1.
  const staticPageCount = font.pages.length;
  for (let i = 0; i < staticPageCount; i++) {
    allocator.seekToNextPage();
  }

  input.store.set(input.fontStoreKey, font, /* upem */ undefined, {
    allocator,
    pageWidth,
    pageHeight,
  });
  // Commit an EMPTY path map alongside the font so the entry's `paths` slot
  // is non-null. The static atlas was baked offline (no harfbuzzjs path
  // extraction at that time), so we have no outlines for the bundled
  // codepoints — but the existence of the entry signals "this slot tracks
  // paths" so the append path in `tryAppendNewCodepoints` can merge new
  // paths into a defined Map rather than racing setPaths semantics. Strokes
  // on the bundled codepoints are filled in lazily by
  // `ensureBundledGlyphPaths` (render path): it extracts each stroked glyph's
  // outline straight from the registered HarfBuzz face into this Map on first
  // stroke. Strokes on subsequently-appended (rare) codepoints get their
  // paths from the worker bake via the append path.
  input.store.setPaths(input.fontStoreKey, new Map<number, string>(), /* upem */ undefined);
  return true;
}
