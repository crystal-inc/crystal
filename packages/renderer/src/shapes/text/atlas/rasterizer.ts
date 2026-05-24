import type { CanvasKit, Typeface } from 'canvaskit-wasm';
import type { AtlasFormat } from './page';

/**
 * A glyph rasterized to a raw pixel buffer ready for atlas upload.
 *
 * - `pixels` is tightly packed: R8 → `width * height` bytes; RGBA8 →
 *   `width * height * 4` bytes.
 * - `baselineX` / `baselineY` is the offset from the tile's top-left to the
 *   glyph's baseline origin. Downstream code adds this to the layout-time
 *   `(x, baseline)` to position the tile correctly.
 */
export interface RasterizedGlyph {
  pixels: Uint8Array;
  width: number;
  height: number;
  format: AtlasFormat;
  baselineX: number;
  baselineY: number;
}

export interface RasterizeInput {
  typeface: Typeface;
  glyphId: number;
  sizePx: number;
  italic: boolean;
  weight: number;
  /**
   * Variable-font axes (e.g. `wght`, `ital`, `slnt`). Routed via
   * `Font.setVariations` when available — the typeface may already be a
   * variation instance, in which case axes are a no-op.
   */
  axes: Record<string, number>;
  /**
   * Subpixel position bin: 0 = origin, 1 = +1/3 px, 2 = +2/3 px. The bin is
   * part of the atlas cache key — three bins is the industry standard
   * (Microsoft Terminal, Skia internal). Sampling beyond 3 bins is
   * imperceptible at typical font sizes and triples cache pressure.
   */
  subpixelBin: 0 | 1 | 2;
  /** CSS color string. Used for COLR glyphs; ignored for grayscale alpha. */
  color: string;
  /** True for COLRv1 emoji — drives RGBA8 output instead of R8. */
  isColorGlyph: boolean;
}

/**
 * CPU-backed Skia glyph rasterizer. CPU path is the explicit choice — the
 * WebGL backend's grayscale AA exhibits the "thinner-than-native" artifact
 * we're avoiding. The output is sampled later via a GPU texture; the
 * rasterization itself is faithful pixel-by-pixel and matches the engine's
 * font metrics exactly.
 *
 * Every `rasterize(...)` call allocates + releases its own Skia handles
 * (Font, Paint, Surface, Image). The class itself holds NO Skia state.
 */
export class SkiaRasterizer {
  private readonly ck: CanvasKit;

  constructor(ck: CanvasKit) {
    this.ck = ck;
  }

  rasterize(input: RasterizeInput): RasterizedGlyph {
    const { ck } = this;
    const font = new ck.Font(input.typeface, input.sizePx);
    const paint = new ck.Paint();
    let surface: ReturnType<CanvasKit['MakeSurface']> | null = null;
    let image: ReturnType<NonNullable<ReturnType<CanvasKit['MakeSurface']>>['makeImageSnapshot']> | null = null;
    try {
      // Subpixel positioning + slight hinting + grayscale AA. NOT
      // `SubpixelAntiAlias` — LCD edging bakes pixel-grid assumptions that
      // break atlas resampling at arbitrary scale + rotation.
      //
      // `Slight` hinting (vs `Normal` previously): only snaps vertical
      // stems to whole pixels, leaves horizontal metrics alone. At small
      // sizes (effective 8-16 px) this preserves stem clarity without
      // distorting glyph advances — the Skia shaping example
      // (canvaskit-wasm 0.19+) pairs Slight with setLinearMetrics for the
      // same reason. `Normal` was over-snapping subpixel-positioned
      // glyphs, producing washed-out edges in the band where the eye
      // notices it most.
      //
      // `setLinearMetrics(true)`: returns advances as fractional values
      // matching the design (not pixel-snapped). The shaper already
      // operates in fractional pixel space (see `skiaRunShape.ts`); this
      // keeps advances stable across bucket transitions so kerning
      // doesn't visibly shift when smooth-zooming through a bucket
      // boundary.
      font.setSubpixel(true);
      font.setHinting(ck.FontHinting.Slight);
      font.setEdging(ck.FontEdging.AntiAlias);
      font.setLinearMetrics(true);

      // Variable-font axes — `setVariations` is optional in the embind API,
      // call only when present. Passing `[]` is harmless.
      const setVariations = (font as unknown as {
        setVariations?: (vars: { axis: string; value: number }[]) => void;
      }).setVariations;
      if (typeof setVariations === 'function') {
        const variations = Object.entries(input.axes).map(([axis, value]) => ({ axis, value }));
        if (variations.length > 0) setVariations.call(font, variations);
      }

      // Foreground color. Skia paints color glyphs (COLRv1) with their own
      // palette; the paint color only matters for monochrome glyphs.
      paint.setColor(ck.parseColorString(input.color || '#000000'));
      paint.setAntiAlias(true);

      // Measure glyph bounds. Pad by 1 px on each side so AA edge pixels are
      // never clipped — Skia returns the ideal box but glyph edges fade out
      // a fractional pixel further.
      const bounds = font.getGlyphBounds([input.glyphId], paint);
      const left = bounds[0] ?? 0;
      const top = bounds[1] ?? 0;
      const right = bounds[2] ?? 0;
      const bottom = bounds[3] ?? 0;
      const pad = 1;
      const tileWidth = Math.max(1, Math.ceil(right - left) + pad * 2);
      const tileHeight = Math.max(1, Math.ceil(bottom - top) + pad * 2);

      // Subpixel offset on the inline axis. Three bins (0, 1/3, 2/3) is the
      // industry standard for AA sub-pixel positioning.
      const subpixelOffset = input.subpixelBin / 3;

      // CPU surface; preserves grayscale AA + hinting precisely.
      surface = ck.MakeSurface(tileWidth, tileHeight);
      if (!surface) {
        throw new Error('SkiaRasterizer: MakeSurface returned null');
      }
      const canvas = surface.getCanvas();
      // Draw the glyph at (pad - left + subpixelOffset, pad - top) so the
      // glyph's bounding box lands inside the padded tile.
      const drawX = pad - left + subpixelOffset;
      const drawY = pad - top;
      canvas.drawGlyphs([input.glyphId], [0, 0], drawX, drawY, font, paint);

      // Read the rasterized pixels. RGBA_8888 is the only universally
      // supported readback format on CanvasKit's CPU surface.
      image = surface.makeImageSnapshot();
      const imageInfo = {
        width: tileWidth,
        height: tileHeight,
        colorType: ck.ColorType.RGBA_8888,
        alphaType: ck.AlphaType.Unpremul,
        colorSpace: ck.ColorSpace.SRGB,
      };
      const bytesPerRow = tileWidth * 4;
      const rgba = image.readPixels(0, 0, imageInfo, undefined, bytesPerRow);
      if (!rgba || !(rgba instanceof Uint8Array)) {
        throw new Error('SkiaRasterizer: readPixels returned no data');
      }

      // For monochrome glyphs the alpha channel carries the AA mask — pack
      // it into a single byte per pixel (R8). For color glyphs (COLRv1
      // emoji) we keep the full RGBA8 buffer.
      const baselineX = pad - left + subpixelOffset;
      const baselineY = pad - top;

      if (input.isColorGlyph) {
        // `readPixels` returned RGBA in row-major order — copy out into a
        // standalone buffer so the caller owns the lifetime independently
        // of any internal CanvasKit memory.
        const pixels = new Uint8Array(rgba.length);
        pixels.set(rgba);
        return {
          pixels,
          width: tileWidth,
          height: tileHeight,
          format: 'RGBA8',
          baselineX,
          baselineY,
        };
      }

      // Extract the alpha channel into an R8 buffer. Pixels are 4 bytes
      // each: R, G, B, A — we take the A byte.
      const pixels = new Uint8Array(tileWidth * tileHeight);
      for (let i = 0; i < pixels.length; i++) {
        pixels[i] = rgba[i * 4 + 3] ?? 0;
      }

      return {
        pixels,
        width: tileWidth,
        height: tileHeight,
        format: 'R8',
        baselineX,
        baselineY,
      };
    } finally {
      // Release every Skia handle. EmbindObjects leak if not deleted —
      // covered by an explicit invariant in the rasterizer tests.
      image?.delete?.();
      surface?.delete?.();
      paint.delete?.();
      font.delete?.();
    }
  }
}
