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
 * Atlas texture upload: PixiJS v8 has no first-class sub-region upload API
 * on TextureSource. We reach into the WebGL backend via
 * `renderer.texture.getGlSource(source)` to grab the `WebGLTexture` handle
 * and call `gl.texSubImage2D` directly. The TextureSource is initialized
 * once (full-page placeholder upload) so its GL resource exists before we
 * sub-image into it.
 */
import {
  BufferImageSource,
  Texture,
  type TextureSource,
  type WebGLRenderer,
} from 'pixi.js';
import type { CanvasKit } from 'canvaskit-wasm';
import type { EngineContext } from '../../../core/EnginePlugin';
import type { EngineSystem } from '../../../systems/SystemLayer';
import { GlyphAtlas, type AtlasLocation, atlasKey, type AtlasKeyInput } from '../atlas/atlas';
import type { AtlasFormat } from '../atlas/page';
import { SkiaRasterizer, type RasterizeInput } from '../atlas/rasterizer';
import { loadCanvasKit } from '../canvaskit/loader';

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

  private context: EngineContext | null = null;
  private currentFrame = 0;

  private atlas = new GlyphAtlas({
    pageWidth: ATLAS_PAGE_WIDTH,
    pageHeight: ATLAS_PAGE_HEIGHT,
    maxPages: ATLAS_MAX_PAGES,
    sweepThreshold: ATLAS_SWEEP_THRESHOLD_FRAMES,
  });

  /**
   * Per-key cache of the `AllocResult` we returned. The atlas tracks bin
   * coordinates internally, but `tileOriginX/Y` come from the rasterizer
   * output and aren't recoverable without re-rasterizing. We mirror the
   * atlas's lifetime: when a sweep evicts a bin, the corresponding key here
   * becomes stale — but the next `getOrAllocGlyph` call for that key sees
   * `atlas.has(key) === false` and re-rasterizes anyway, refreshing this
   * entry.
   */
  private locationCache = new Map<string, AllocResult>();

  // CanvasKit + rasterizer lazy-init state.
  private ck: CanvasKit | null = null;
  private ckPending: Promise<CanvasKit> | null = null;
  private rasterizer: SkiaRasterizer | null = null;

  // Per-format GPU pages. Index aligns with the atlas's internal pages: we
  // allocate the GPU page exactly when the atlas first reports a new
  // `pageIndex` for that format.
  private gpuPages: Record<AtlasFormat, AtlasPageGpu[]> = { R8: [], RGBA8: [] };

  init(context: EngineContext): void {
    this.context = context;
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
    await this.ensureCanvasKit();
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

    // Fast path: glyph already lives in the atlas. The location cache mirrors
    // the atlas — if the atlas evicted the bin, the cache is also stale, but
    // we gate on `atlas.has(...)` first so a stale cache entry is never used.
    if (this.atlas.has(key, format)) {
      const cached = this.locationCache.get(key);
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

    this.ensureGpuPage(location.pageIndex, format);
    this.uploadTile(location, tile.pixels);

    const result: AllocResult = {
      location,
      tileOriginX: tile.baselineX,
      tileOriginY: tile.baselineY,
    };
    this.locationCache.set(key, result);
    return result;
  }

  destroy(): void {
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
    this.context = null;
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
      this.rasterizer = new SkiaRasterizer(this.ck);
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
   * Upload `tile.pixels` to the GL texture backing `gpuPages[format][pageIndex]`
   * at the bin's location via raw WebGL2 `texSubImage2D`. PixiJS v8 has no
   * first-class sub-region upload API on TextureSource, so we use the
   * `getGlSource(source)` → `GlTexture.texture` (the raw `WebGLTexture`) path.
   *
   * Bumps `source.update()` afterwards so any cached bind groups invalidate.
   */
  private uploadTile(location: AtlasLocation, pixels: Uint8Array): void {
    if (!this.context) return;
    const renderer = this.context.app.renderer as unknown as WebGLRenderer;
    const gl = renderer.gl as unknown as WebGL2RenderingContext | undefined;
    if (!gl) return;

    const pages = this.gpuPages[location.format];
    const page = pages[location.pageIndex];
    if (!page) return;

    // Force PixiJS to allocate the GL texture for this source if it hasn't
    // already (otherwise `getGlSource` returns an empty wrapper without a
    // .texture handle).
    const textureSystem = renderer.texture;
    if (!textureSystem) return;
    let glTex: unknown;
    try {
      // initSource is the v8 hook that allocates the WebGLTexture object
      // and uploads the initial resource. Safe to call on every upload —
      // PixiJS short-circuits after the first.
      if (
        typeof (textureSystem as { initSource?: (s: TextureSource) => void }).initSource === 'function'
      ) {
        (textureSystem as { initSource: (s: TextureSource) => void }).initSource(page.source);
      }
      const getGlSource = (textureSystem as {
        getGlSource?: (s: TextureSource) => { texture: WebGLTexture } | null;
      }).getGlSource;
      glTex = getGlSource ? getGlSource.call(textureSystem, page.source) : null;
    } catch {
      return;
    }
    const handle = (glTex as { texture?: WebGLTexture } | null)?.texture;
    if (!handle) return;

    gl.bindTexture(gl.TEXTURE_2D, handle);
    const previousAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    try {
      const before = gl.getError();
      // R8 pixels (1 byte / pixel from the alpha extraction) need to be
      // expanded to RGBA before upload, because every atlas page is RGBA8
      // (see `createGpuPage` comment). We pack the alpha into the R channel
      // so the shader's `tex.r` read still works.
      let uploadPixels: Uint8Array = pixels;
      if (location.format === 'R8') {
        const rgba = new Uint8Array(location.w * location.h * 4);
        for (let i = 0; i < pixels.length; i++) {
          const a = pixels[i]!;
          rgba[i * 4 + 0] = a;
          rgba[i * 4 + 1] = a;
          rgba[i * 4 + 2] = a;
          rgba[i * 4 + 3] = a;
        }
        uploadPixels = rgba;
      }
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        location.x,
        location.y,
        location.w,
        location.h,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        uploadPixels,
      );
      const err = gl.getError();
      if (err !== gl.NO_ERROR || before !== gl.NO_ERROR) {
        // eslint-disable-next-line no-console
        console.warn('[TextAtlas] texSubImage2D error', {
          before, err, format: location.format, w: location.w, h: location.h,
          pixelsLen: pixels.length, pixelsNonZero: pixels.some((b) => b !== 0),
        });
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[TextAtlas] texSubImage2D throw', e);
    } finally {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousAlignment);
    }

    // Signal that the source's pixel content changed so cached bindings
    // refresh. PixiJS doesn't otherwise know we mutated the GL handle.
    page.source.update?.();
  }
}
