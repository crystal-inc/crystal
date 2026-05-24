/**
 * TextAtlasService — CanvasEngine-level plugin that owns the shared glyph
 * atlas, the per-format GPU textures, and the CanvasKit-backed rasterizer.
 *
 * Why CanvasEngine-level? Each text node would otherwise carry its own
 * atlas, wasting GPU memory and re-rasterizing every glyph per node.
 * Sharing the atlas across all text nodes is the whole point of having
 * one — `'a'` at 16px Inter Regular is the same texture whether it lives
 * in a heading or a footnote.
 *
 * Lazy CanvasKit init: the plugin is registered at engine setup, but the
 * CanvasKit WASM only loads on the first `getOrAllocGlyph(...)` call.
 * Engines that never render text never pay the load cost.
 *
 * Atlas texture upload: PixiJS v8 owns the texture lifecycle and may
 * re-upload the source from its underlying `BufferImageSource.resource`
 * buffer (e.g. on context loss, bind-group rebuild, or initial alloc).
 * We can't bypass that by writing directly to the `WebGLTexture` — those
 * writes would be silently overwritten by the next re-upload from the
 * zero-initialized buffer. Instead we write the glyph pixels into the
 * source buffer at the bin's (x, y, w, h) offset and call
 * `source.update()` so PixiJS re-uploads the dirty buffer on next draw.
 */
import {
  BufferImageSource,
  Rectangle,
  Texture,
  type TextureSource,
} from 'pixi.js';
import type { CanvasKit } from 'canvaskit-wasm';
import type { EngineContext } from '../../../core/EnginePlugin';
import type { EngineSystem } from '../../../systems/SystemLayer';
import { GlyphAtlas, type AtlasLocation, atlasKey, type AtlasKeyInput } from '../atlas/atlas';
import type { AtlasFormat } from '../atlas/page';
import { SkiaRasterizer, type RasterizeInput } from '../atlas/rasterizer';
import { loadCanvasKit } from '../canvaskit/loader';
import type { FontLoader } from '../fonts/fontLoader';

const ATLAS_PAGE_WIDTH = 2048;
const ATLAS_PAGE_HEIGHT = 2048;
const ATLAS_MAX_PAGES = 8;
const ATLAS_SWEEP_THRESHOLD_FRAMES = 600;

interface AtlasPageGpu {
  source: TextureSource;
  texture: Texture;
}

export interface AllocResult {
  /** The atlas tile the glyph was placed into. */
  location: AtlasLocation;
  /** Tile-space offset to the glyph's pen origin (x). */
  tileOriginX: number;
  /** Tile-space offset to the glyph's pen origin (baseline y). */
  tileOriginY: number;
  /** Atlas key — pass to `getTextureForGlyph` to fetch the cached wrapper. */
  key: string;
}

/**
 * Input the caller passes to allocate/upload a glyph. The atlas key fields
 * are derived inside the service so callers can't drift from the keying scheme.
 */
export interface AllocInput extends AtlasKeyInput {
  /** Rasterization parameters — used only if the key isn't already in the atlas. */
  rasterize: Omit<RasterizeInput, 'glyphId' | 'subpixelBin'>;
}

/**
 * Shared glyph atlas / rasterizer / GPU texture service. Registered as a
 * CanvasEngine system; consumed by `TextShape` via `EngineContext.getPlugin`.
 *
 * Implements `EngineSystem` so it slots into the `SystemLayer`. The `update()`
 * hook advances the LRU sweep frame counter once per render tick — the atlas
 * uses this to evict tiles that haven't been touched in N frames.
 */
export class TextAtlasService implements EngineSystem {
  readonly name = 'text-atlas';

  private currentFrame = 0;
  private unsubscribeEviction: (() => void) | null = null;
  private unsubscribeFontLoaded: (() => void) | null = null;
  private requestRender: (() => void) | null = null;
  /**
   * Captured at init. When a lazy font finishes loading we mark the engine
   * dirty (not just request a stage render) so the renderer's dirty pipeline
   * runs `systems.update()` + `rendering.render()` — those are what trigger
   * `TextShape.onUpdate()` → `recompute()`. Without this, the previously
   * blank text runs keep their stale sprites until some unrelated change
   * marks them dirty.
   */
  private dirtyMarkAll: (() => void) | null = null;
  /**
   * Per-(family|weight|italic) marker that we've already asked the loader
   * for this font. Without it, every recompute on a doc using a missing
   * font would re-call `ensureFontLoaded` per-glyph per-frame — the loader
   * coalesces fetches but the bookkeeping is still wasted work.
   */
  private requestedFonts = new Set<string>();

  private readonly fontLoader: FontLoader | null;

  /**
   * Inject the lazy font loader. Constructor-injected so the service stays
   * testable in isolation (pass `null` from the harness — the request path
   * becomes a no-op and TextShape's missing-font fallback runs as it did
   * before the lazy pipeline existed).
   */
  constructor(fontLoader: FontLoader | null = null) {
    this.fontLoader = fontLoader;
  }

  private atlas = new GlyphAtlas({
    pageWidth: ATLAS_PAGE_WIDTH,
    pageHeight: ATLAS_PAGE_HEIGHT,
    maxPages: ATLAS_MAX_PAGES,
    sweepThreshold: ATLAS_SWEEP_THRESHOLD_FRAMES,
  });

  /**
   * Per-(key, format) cache of `PIXI.Texture` wrappers framed against the
   * shared atlas page sources. Without this, every `TextShape` recomputation
   * would `new PIXI.Texture(...)` per glyph — a 5000-glyph doc allocates
   * 5000 disposable wrapper objects per keystroke. Atlas bin coords are
   * immutable for the bin's lifetime, so the wrapper is safe to share.
   *
   * Keys include `format` because the atlas is format-segregated internally
   * (R8 vs RGBA8) and the same glyph key could in principle exist in both
   * formats once COLR color emoji is wired — without format in the cache
   * key, the R8 wrapper would shadow the RGBA8 one and the shader would
   * sample the wrong source page.
   *
   * Invalidated via `atlas.onEvict(...)`: when a bin gets swept the wrapper
   * is destroyed (texture only — the source belongs to the atlas page).
   */
  private textureCache = new Map<string, Texture>();

  /**
   * Per-(key, format) cache of the `AllocResult` we returned. The atlas
   * tracks bin coordinates internally, but `tileOriginX/Y` come from the
   * rasterizer output and aren't recoverable without re-rasterizing. We
   * mirror the atlas's lifetime: when a sweep evicts a bin, the matching
   * cache entry is dropped by the eviction listener. Without the listener
   * cleanup, evicted-then-never-re-requested glyphs leak forever — the
   * `atlas.has(key)` short-circuit only protects steady-state hits.
   */
  private locationCache = new Map<string, AllocResult>();

  /**
   * Build the (atlasKey, format) compound used by both `textureCache` and
   * `locationCache`. Keeping the encoding in one place ensures cache writes
   * and the eviction listener cleanup never drift.
   */
  private static serviceCacheKey(atlasKeyStr: string, format: AtlasFormat): string {
    return `${atlasKeyStr}|${format}`;
  }

  /**
   * Pages whose backing buffer was modified during the current recompute and
   * still need `source.update()` to flag PixiJS for re-upload. Batched so a
   * recompute that allocates 100 new glyphs into the same page marks the
   * source dirty once at flush time instead of 100 times during upload — same
   * GPU work, but no wasted bookkeeping in PixiJS's per-mark-dirty path.
   *
   * Contract: callers (`TextShape.buildSprites`) MUST invoke
   * `flushDirtyPages()` once after the recompute finishes allocating glyphs
   * and before the renderer draws. The atlas service itself never auto-flushes.
   */
  private dirtyPages = new Set<TextureSource>();

  // CanvasKit + rasterizer lazy-init state.
  private ck: CanvasKit | null = null;
  private ckPending: Promise<CanvasKit> | null = null;
  private rasterizer: SkiaRasterizer | null = null;

  /**
   * Flipped by `destroy()`. Once true, `getOrAllocGlyph` short-circuits to
   * `null` so a stray late call from a torn-down TextShape can't reach into
   * the cleared GPU pages / texture cache. Without this guard, the atlas
   * could still report `atlas.has(key)` as true for a moment because its
   * internal bins outlive the GPU teardown — leading to a `getTextureForGlyph`
   * call against a destroyed source.
   */
  private destroyed = false;

  // Per-format GPU pages. Index aligns with the atlas's internal pages: we
  // allocate the GPU page exactly when the atlas first reports a new
  // `pageIndex` for that format.
  private gpuPages: Record<AtlasFormat, AtlasPageGpu[]> = { R8: [], RGBA8: [] };

  init(context: EngineContext): void {
    this.requestRender = context.requestRender;
    this.dirtyMarkAll = () => context.dirtyTracker.markAll();
    // Drop cached Texture wrappers AND the locationCache entry when the
    // atlas evicts a bin. Two reasons:
    //   1. A reused bin's coords can differ from the prior glyph's — a
    //      stale Texture wrapper would sample the wrong tile.
    //   2. A glyph that's evicted and never re-requested would leak its
    //      locationCache entry forever; the `atlas.has(key)` gate only
    //      protects against returning stale entries on the hot path.
    // Source is owned by the atlas page — we only destroy the wrapper.
    this.unsubscribeEviction = this.atlas.onEvict((id, format) => {
      const cacheKey = TextAtlasService.serviceCacheKey(id, format);
      const texture = this.textureCache.get(cacheKey);
      if (texture) {
        this.textureCache.delete(cacheKey);
        try {
          texture.destroy(false);
        } catch {
          // Already destroyed — non-fatal.
        }
      }
      this.locationCache.delete(cacheKey);
    });

    // When a lazy font finishes loading, every TextShape that skipped a
    // run for missing-font reasons needs a chance to retry. Mark all dirty
    // so the dirty pipeline runs systems.update() + rendering.render() —
    // those are what trigger TextShape.onUpdate → recompute. Just calling
    // `requestRender()` schedules a stage render but skips the dirty
    // pipeline (it short-circuits on `dirty.isEmpty`), leaving previously
    // blank text runs stale until some unrelated change marks them dirty.
    if (this.fontLoader) {
      this.unsubscribeFontLoaded = this.fontLoader.onFontLoaded(() => {
        this.dirtyMarkAll?.();
        this.requestRender?.();
      });
    }
  }

  /**
   * Mark a (family, weight, italic) as needed by the live document and
   * kick off the lazy fetch. Called by `TextShape.buildSprites` when
   * `getNearestRegistered` returns null AND the family lives in the
   * manifest. No-op when no loader was injected (the bundled-font
   * fallback path keeps behavior unchanged for harness tests).
   */
  requestFont(family: string, weight: number, italic: boolean): void {
    if (!this.fontLoader || this.destroyed) return;
    const key = `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
    if (this.requestedFonts.has(key)) return;
    this.requestedFonts.add(key);
    // Fire-and-forget — the loader handles its own state tracking and the
    // `onFontLoaded` subscription above re-renders once the binary lands.
    void this.fontLoader.ensureFontLoaded(family, weight, italic).catch((err) => {
      // Loader already marked the slot 'failed'; logging here is purely
      // for surface visibility. The next recompute sees 'failed' state
      // and TextShape's existing skip path keeps the run blank.
      console.warn(
        `[TextAtlasService] font load failed for ${family} ${weight}${italic ? ' italic' : ''}`,
        err,
      );
    });
  }

  /**
   * Lazy-load the subset whose `unicode-range` covers `codepoint` for the
   * slot. Called by the renderer's run segmenter when a codepoint isn't
   * covered by any currently-registered subset (e.g. Cyrillic / Greek /
   * Vietnamese / Thai characters appearing in a font whose CSS we've
   * already parsed but whose covering binary we haven't fetched yet).
   *
   * Deduped per (family, weight, italic, codepoint) so a paragraph full of
   * the same Cyrillic codepoints doesn't spam the network on every
   * recompute. The loader itself coalesces concurrent fetches at the URL
   * layer, but this dedup at the service layer avoids even the dedup
   * lookup for hot repeated chars.
   */
  requestSubsetForCodepoint(
    family: string,
    weight: number,
    italic: boolean,
    codepoint: number,
  ): void {
    if (!this.fontLoader || this.destroyed) return;
    const key = `${family}|${weight}|${italic ? 'italic' : 'normal'}|cp:${codepoint}`;
    if (this.requestedFonts.has(key)) return;
    this.requestedFonts.add(key);
    // Two parallel paths. Both no-op fast when not applicable:
    //   1) per-font subset fetch — covers Cyrillic / Greek / Vietnamese /
    //      Thai et al. by extending the picked font's coverage (the loader
    //      checks if the family's CSS declares a covering subset).
    //   2) system fallback fetch — covers CJK by registering an invisible
    //      Noto Sans JP / SC / KR typeface scoped to this codepoint. The
    //      loader's `classifyCodepointForCjkFallback` decides script
    //      routing; no-ops when no fallback manifest is installed or the
    //      codepoint isn't CJK.
    // Whichever resolves first triggers the engine markAll → recompute
    // retry path; the other returns no-op if it didn't have work to do.
    void this.fontLoader
      .ensureSubsetForCodepoint(family, weight, italic, codepoint)
      .catch((err) => {
        console.warn(
          `[TextAtlasService] subset fetch failed for ${family} ${weight}${italic ? ' italic' : ''} codepoint U+${codepoint.toString(16).toUpperCase()}`,
          err,
        );
      });
    void this.fontLoader.ensureSystemFallbackForCodepoint(codepoint).catch((err) => {
      console.warn(
        `[TextAtlasService] system-fallback fetch failed for codepoint U+${codepoint.toString(16).toUpperCase()}`,
        err,
      );
    });
  }

  /**
   * Per-frame tick. Advances the atlas's LRU sweep counter so stale tiles
   * eventually age out. Called by `SystemLayer.update()` every render frame.
   */
  update(): void {
    this.currentFrame += 1;
    this.atlas.advanceFrame(this.currentFrame);
  }

  /**
   * Get the GPU `TextureSource` for an atlas page. Used by TextShape to frame
   * Sprites against the shared atlas page. Page may not exist yet — returns
   * null in that case.
   */
  getTextureSource(format: AtlasFormat, pageIndex: number): TextureSource | null {
    return this.gpuPages[format][pageIndex]?.source ?? null;
  }

  /** Page dimensions (square, identical across pages). */
  get pageWidth(): number {
    return ATLAS_PAGE_WIDTH;
  }

  get pageHeight(): number {
    return ATLAS_PAGE_HEIGHT;
  }

  /**
   * Look up or rasterize+upload a single glyph. Returns the atlas location
   * and the pen-origin offset inside the tile, or `null` if the atlas is
   * full / the glyph is too large to fit. Caller must skip the glyph on null.
   */
  async getOrAllocGlyph(input: AllocInput): Promise<AllocResult | null> {
    if (this.destroyed) return null;
    await this.ensureCanvasKit();
    if (this.destroyed) return null;
    if (!this.rasterizer) return null;

    const key = atlasKey({
      fontHash: input.fontHash,
      sizeBucket: input.sizeBucket,
      weight: input.weight,
      glyphId: input.glyphId,
      axes: input.axes,
      subpixelBin: input.subpixelBin,
    });
    const format: AtlasFormat = input.rasterize.isColorGlyph ? 'RGBA8' : 'R8';
    const cacheKey = TextAtlasService.serviceCacheKey(key, format);

    // Fast path: glyph already lives in the atlas. The location cache mirrors
    // the atlas — if the atlas evicted the bin, the cache is also stale, but
    // we gate on `atlas.has(...)` first so a stale cache entry is never used.
    if (this.atlas.has(key, format)) {
      const cached = this.locationCache.get(cacheKey);
      if (cached) {
        this.atlas.touch(key, format, this.currentFrame);
        return cached;
      }
      // Atlas has the bin but we lost the per-key cache (shouldn't happen
      // in steady state). Fall through to re-rasterize.
    }

    // Slow path: rasterize, alloc, upload.
    const tile = this.rasterizer.rasterize({
      ...input.rasterize,
      glyphId: input.glyphId,
      subpixelBin: input.subpixelBin,
    });

    const location = this.atlas.alloc(tile.width, tile.height, key, tile.format);
    if (!location) return null;

    // Use `location.format` (authoritative — came from the rasterizer via
    // `tile.format` and was used by the atlas to pick a page) rather than
    // the locally computed `format`. They match today, but coupling to the
    // location prevents a silent drift if the rasterizer ever picks a
    // different format than `isColorGlyph` implies.
    this.ensureGpuPage(location.pageIndex, location.format);
    this.uploadTile(location, tile.pixels);

    const result: AllocResult = {
      location,
      tileOriginX: tile.baselineX,
      tileOriginY: tile.baselineY,
      key,
    };
    this.locationCache.set(cacheKey, result);
    return result;
  }

  /**
   * Get the framed `PIXI.Texture` for an allocated glyph. The wrapper is
   * cached per key so re-rendering 5000 glyphs/frame doesn't allocate 5000
   * disposable `Texture` objects per frame. The cache is invalidated by the
   * atlas's eviction listener so a swept-then-re-allocated bin always gets a
   * fresh wrapper framed at the current coords.
   */
  getTextureForGlyph(key: string, location: AtlasLocation): Texture | null {
    if (this.destroyed) return null;
    const cacheKey = TextAtlasService.serviceCacheKey(key, location.format);
    const cached = this.textureCache.get(cacheKey);
    if (cached) return cached;
    const source = this.gpuPages[location.format][location.pageIndex]?.source;
    if (!source) return null;
    const texture = new Texture({
      source,
      frame: new Rectangle(location.x, location.y, location.w, location.h),
    });
    this.textureCache.set(cacheKey, texture);
    return texture;
  }

  destroy(): void {
    // Flag flipped FIRST — any in-flight `getOrAllocGlyph` waiting on the
    // CanvasKit promise will see `destroyed === true` post-await and bail
    // before touching the cleared caches / GPU pages below.
    this.destroyed = true;
    if (this.unsubscribeEviction) {
      this.unsubscribeEviction();
      this.unsubscribeEviction = null;
    }
    if (this.unsubscribeFontLoaded) {
      this.unsubscribeFontLoaded();
      this.unsubscribeFontLoaded = null;
    }
    this.requestedFonts.clear();
    this.requestRender = null;
    this.dirtyMarkAll = null;
    for (const texture of this.textureCache.values()) {
      try {
        texture.destroy(false);
      } catch {
        // Already destroyed — non-fatal.
      }
    }
    this.textureCache.clear();
    for (const format of Object.keys(this.gpuPages) as AtlasFormat[]) {
      for (const page of this.gpuPages[format]) {
        try {
          page.texture.destroy(false);
        } catch {
          // Already destroyed — non-fatal.
        }
        try {
          page.source.destroy();
        } catch {
          // Already destroyed — non-fatal.
        }
      }
      this.gpuPages[format] = [];
    }
    this.locationCache.clear();
    this.dirtyPages.clear();
    this.ck = null;
    this.ckPending = null;
    this.rasterizer = null;
  }

  // ---------- internals ----------

  private async ensureCanvasKit(): Promise<void> {
    if (this.ck) return;
    if (!this.ckPending) {
      this.ckPending = loadCanvasKit();
    }
    try {
      this.ck = await this.ckPending;
      // Two concurrent `ensureCanvasKit` callers both await the same
      // `ckPending` promise and both fall through here; guard so the second
      // doesn't orphan the first rasterizer.
      if (!this.rasterizer) {
        this.rasterizer = new SkiaRasterizer(this.ck);
      }
    } catch (err) {
      this.ckPending = null;
      throw err;
    }
  }

  private ensureGpuPage(pageIndex: number, format: AtlasFormat): void {
    const pages = this.gpuPages[format];
    while (pages.length <= pageIndex) {
      pages.push(this.createGpuPage(format));
    }
  }

  private createGpuPage(format: AtlasFormat): AtlasPageGpu {
    // NOTE: we allocate every page as RGBA8 regardless of format. WebGL2's
    // R8/RED format requires precise internal-format management that PixiJS
    // v8's `'r8unorm'` format translation handles inconsistently across the
    // WebGL backend (the texture is created but our `gl.RED` texSubImage2D
    // upload silently lands on the wrong target). Using RGBA8 + expanding R8
    // pixel buffers to RGBA on upload trades a 4× VRAM cost (atlas pages cap
    // at ~134MB for 8×2048×2048×RGBA) for guaranteed correct sampling and a
    // simpler bind-state contract. Format hint is kept on the location for
    // shader-branching via `aFieldType`.
    const bytes = ATLAS_PAGE_WIDTH * ATLAS_PAGE_HEIGHT * 4;
    const data = new Uint8Array(bytes);
    const source = new BufferImageSource({
      resource: data,
      width: ATLAS_PAGE_WIDTH,
      height: ATLAS_PAGE_HEIGHT,
      format: 'rgba8unorm',
      alphaMode: 'no-premultiply-alpha',
      label: `text-atlas-${format}-${this.gpuPages[format].length}`,
    });
    const texture = new Texture({ source });
    return { source, texture };
  }

  /**
   * Write `tile.pixels` into the page's underlying `BufferImageSource.resource`
   * buffer at the bin's (x, y, w, h) sub-rectangle, then call `source.update()`
   * so PixiJS re-uploads the dirty buffer on its next draw.
   *
   * Why not `gl.texSubImage2D` against the raw `WebGLTexture`? PixiJS v8
   * owns the texture lifecycle and may re-upload from the source's buffer
   * (on context loss, bind-group rebuild, or initial alloc). Direct GL writes
   * would be silently overwritten by the zero-initialized buffer on the next
   * re-upload, leaving the atlas all-zero from the shader's perspective.
   */
  private uploadTile(location: AtlasLocation, pixels: Uint8Array): void {
    const pages = this.gpuPages[location.format];
    const page = pages[location.pageIndex];
    if (!page) return;

    // BufferImageSource exposes its backing Uint8Array via `resource`. We
    // write directly into it at the right byte offset for the tile's (x, y).
    const buffer = (page.source as unknown as { resource: Uint8Array }).resource;
    if (!buffer) return;

    const pageW = page.source.width;
    if (location.format === 'R8') {
      // R8 source data (1 byte / pixel from alpha extraction) — expand to
      // RGBA in the target buffer. Every atlas page is RGBA8 (see
      // `createGpuPage` comment); we replicate the alpha into RGB+A so the
      // shader's channel reads keep working regardless of branch.
      for (let row = 0; row < location.h; row++) {
        for (let col = 0; col < location.w; col++) {
          const srcIdx = row * location.w + col;
          const dstX = location.x + col;
          const dstY = location.y + row;
          const dstIdx = (dstY * pageW + dstX) * 4;
          const a = pixels[srcIdx] ?? 0;
          buffer[dstIdx + 0] = a;
          buffer[dstIdx + 1] = a;
          buffer[dstIdx + 2] = a;
          buffer[dstIdx + 3] = a;
        }
      }
    } else {
      // RGBA8 source: pixels.length === w * h * 4. Copy row-by-row.
      for (let row = 0; row < location.h; row++) {
        const srcRowStart = row * location.w * 4;
        const dstRowStart = ((location.y + row) * pageW + location.x) * 4;
        for (let i = 0; i < location.w * 4; i++) {
          buffer[dstRowStart + i] = pixels[srcRowStart + i] ?? 0;
        }
      }
    }

    // Mark the page dirty — caller invokes `flushDirtyPages()` once per
    // recompute to coalesce all the per-tile marks into a single
    // `source.update()` per touched page.
    this.dirtyPages.add(page.source);
  }

  /**
   * Flush every pending per-page `source.update()` call. Called once per
   * recompute by the consumer (`TextShape.buildSprites`) after the recompute
   * has finished allocating all its glyphs. Coalesces the N-per-tile marks
   * into one mark per touched page. Idempotent: a no-op flush after an
   * empty recompute is fine.
   */
  flushDirtyPages(): void {
    for (const source of this.dirtyPages) {
      try {
        source.update();
      } catch {
        // Source may have been destroyed mid-flight — ignore so a teardown
        // race doesn't break the next paint.
      }
    }
    this.dirtyPages.clear();
  }
}
