import { describe, it, expect, vi } from 'vitest';
import { SkiaRasterizer, type RasterizeInput } from '../../../../src/shapes/text/atlas/rasterizer';

/**
 * Per-test fake CanvasKit. Each rasterize() call constructs Font + Paint +
 * Surface + Image — every handle must be deleted, so each test starts with
 * fresh spies and asserts the cleanup contract directly.
 */
function makeFakeCk(opts: {
  glyphBoundsLTRB?: [number, number, number, number];
  /** RGBA pixels Skia "renders" — defaults to a 2×2 block of alpha=200. */
  pixels?: Uint8Array;
  width?: number;
  height?: number;
  drawGlyphs?: ReturnType<typeof vi.fn>;
} = {}) {
  const fontDelete = vi.fn();
  const paintDelete = vi.fn();
  const surfaceDelete = vi.fn();
  const imageDelete = vi.fn();

  const setSubpixel = vi.fn();
  const setHinting = vi.fn();
  const setEdging = vi.fn();
  const setLinearMetrics = vi.fn();
  const setColor = vi.fn();
  const setAntiAlias = vi.fn();
  const getGlyphBounds = vi.fn(
    () => new Float32Array(opts.glyphBoundsLTRB ?? [0, -8, 8, 0]),
  );

  const drawGlyphs = opts.drawGlyphs ?? vi.fn();
  const readPixels = vi.fn(() => opts.pixels ?? new Uint8Array(10 * 10 * 4).fill(200));
  const makeImageSnapshot = vi.fn(() => ({ readPixels, delete: imageDelete }));
  const getCanvas = vi.fn(() => ({ drawGlyphs }));

  const surface = {
    getCanvas,
    makeImageSnapshot,
    delete: surfaceDelete,
  };
  const MakeSurface = vi.fn(() => surface);

  // Font is a class; tests use `new ck.Font(typeface, size)`.
  class FakeFont {
    setSubpixel = setSubpixel;
    setHinting = setHinting;
    setEdging = setEdging;
    setLinearMetrics = setLinearMetrics;
    delete = fontDelete;
    getGlyphBounds = getGlyphBounds;
  }
  class FakePaint {
    setColor = setColor;
    setAntiAlias = setAntiAlias;
    delete = paintDelete;
  }

  const ck = {
    MakeSurface,
    Font: FakeFont,
    Paint: FakePaint,
    FontHinting: { None: 0, Slight: 1, Normal: 2, Full: 3 },
    FontEdging: { Alias: 0, AntiAlias: 1, SubpixelAntiAlias: 2 },
    ColorType: { RGBA_8888: 'RGBA_8888' },
    AlphaType: { Unpremul: 'Unpremul' },
    ColorSpace: { SRGB: 'SRGB' },
    parseColorString: vi.fn(() => [0, 0, 0, 1]),
  } as unknown as Parameters<typeof SkiaRasterizer extends new (ck: infer T) => unknown ? never : never>[0];

  return {
    ck,
    spies: {
      MakeSurface, makeImageSnapshot, readPixels, drawGlyphs, getGlyphBounds,
      setSubpixel, setHinting, setEdging, setLinearMetrics, setColor, setAntiAlias,
      fontDelete, paintDelete, surfaceDelete, imageDelete,
    },
  };
}

function baseInput(overrides: Partial<RasterizeInput> = {}): RasterizeInput {
  return {
    typeface: { delete: vi.fn() } as unknown as RasterizeInput['typeface'],
    glyphId: 42,
    sizePx: 16,
    italic: false,
    weight: 400,
    axes: {},
    subpixelBin: 0,
    color: '#111111',
    isColorGlyph: false,
    ...overrides,
  };
}

describe('SkiaRasterizer', () => {
  it('rasterizes a monochrome glyph to R8 format', () => {
    const { ck, spies } = makeFakeCk({
      glyphBoundsLTRB: [0, -8, 8, 0],
      // 10×8 = 80 RGBA pixels; alpha varies so the R8 output is well-formed.
      pixels: (() => {
        const buf = new Uint8Array(10 * 8 * 4);
        for (let i = 0; i < 10 * 8; i++) buf[i * 4 + 3] = (i * 7) & 0xff;
        return buf;
      })(),
    });
    const rasterizer = new SkiaRasterizer(ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);
    const out = rasterizer.rasterize(baseInput());

    expect(out.format).toBe('R8');
    expect(out.pixels.length).toBe(out.width * out.height);
    // Padding of 1 px each side means width = ceil(8 - 0) + 2 = 10,
    // height = ceil(0 - -8) + 2 = 10.
    expect(out.width).toBe(10);
    expect(out.height).toBe(10);

    // Verify the rendering knobs were configured on the Font:
    expect(spies.setSubpixel).toHaveBeenCalledWith(true);
    expect(spies.setHinting).toHaveBeenCalledWith((ck as { FontHinting: { Slight: number } }).FontHinting.Slight);
    expect(spies.setEdging).toHaveBeenCalledWith((ck as { FontEdging: { AntiAlias: number } }).FontEdging.AntiAlias);
    expect(spies.setLinearMetrics).toHaveBeenCalledWith(true);
  });

  it('rasterizes a color glyph to RGBA8 format with full pixel buffer', () => {
    const { ck } = makeFakeCk({
      glyphBoundsLTRB: [0, -16, 16, 0],
      pixels: new Uint8Array(18 * 18 * 4).fill(123),
    });
    const rasterizer = new SkiaRasterizer(ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);
    const out = rasterizer.rasterize(baseInput({ isColorGlyph: true }));
    expect(out.format).toBe('RGBA8');
    expect(out.pixels.length).toBe(out.width * out.height * 4);
  });

  it('applies subpixel offset based on subpixelBin (0, 1/3, 2/3)', () => {
    const ckPair = makeFakeCk();
    const rasterizer = new SkiaRasterizer(ckPair.ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);

    rasterizer.rasterize(baseInput({ subpixelBin: 0 }));
    rasterizer.rasterize(baseInput({ subpixelBin: 1 }));
    rasterizer.rasterize(baseInput({ subpixelBin: 2 }));

    // drawGlyphs(glyphs, positions, drawX, drawY, font, paint)
    const drawXBin0 = ckPair.spies.drawGlyphs.mock.calls[0]![2];
    const drawXBin1 = ckPair.spies.drawGlyphs.mock.calls[1]![2];
    const drawXBin2 = ckPair.spies.drawGlyphs.mock.calls[2]![2];
    // With bounds [0, -8, 8, 0] and pad=1, baseDrawX = 1. Subpixel bins
    // shift by 0, 1/3, 2/3.
    expect(drawXBin0).toBeCloseTo(1, 6);
    expect(drawXBin1).toBeCloseTo(1 + 1 / 3, 6);
    expect(drawXBin2).toBeCloseTo(1 + 2 / 3, 6);
  });

  it('releases every Skia handle after rasterize (success path)', () => {
    const { ck, spies } = makeFakeCk();
    const rasterizer = new SkiaRasterizer(ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);
    rasterizer.rasterize(baseInput());
    expect(spies.fontDelete).toHaveBeenCalledTimes(1);
    expect(spies.paintDelete).toHaveBeenCalledTimes(1);
    expect(spies.surfaceDelete).toHaveBeenCalledTimes(1);
    expect(spies.imageDelete).toHaveBeenCalledTimes(1);
  });

  it('releases handles even when MakeSurface returns null (failure path)', () => {
    const { ck, spies } = makeFakeCk();
    // Force MakeSurface to return null mid-call.
    (ck as { MakeSurface: ReturnType<typeof vi.fn> }).MakeSurface = vi.fn(() => null);
    const rasterizer = new SkiaRasterizer(ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);
    expect(() => rasterizer.rasterize(baseInput())).toThrow(/MakeSurface/);
    // Font + Paint were still allocated before the throw — must be released.
    expect(spies.fontDelete).toHaveBeenCalledTimes(1);
    expect(spies.paintDelete).toHaveBeenCalledTimes(1);
  });

  it('reports the baseline offset within the padded tile', () => {
    const { ck } = makeFakeCk({ glyphBoundsLTRB: [-2, -12, 6, 2] });
    // pad=1, so baselineX = 1 - (-2) + subpixelOffset(0) = 3
    //       baselineY = 1 - (-12) = 13
    const rasterizer = new SkiaRasterizer(ck as unknown as ConstructorParameters<typeof SkiaRasterizer>[0]);
    const out = rasterizer.rasterize(baseInput({ subpixelBin: 0 }));
    expect(out.baselineX).toBeCloseTo(3, 6);
    expect(out.baselineY).toBeCloseTo(13, 6);
  });
});
