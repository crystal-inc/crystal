// packages/renderer/__tests__/render-core/channels/decodeImageBitmap.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  decodeToRgba,
  isOffThreadDecodeAvailable,
} from '../../../src/render-core/channels/decodeImageBitmap';

/**
 * Off-thread image decode (the C.5 perf fix): the encoded bytes are decoded via
 * the browser's `createImageBitmap` (OFF the render thread), drawn to an
 * `OffscreenCanvas`, and read back as raw RGBA — so render-core never runs its
 * `from_encoded` decode on the render thread (`decodeUs` ≈ 0). jsdom has neither
 * primitive, so these tests stub both: a fake `createImageBitmap` (asserting it
 * is the decode path) + a fake `OffscreenCanvas` 2d context yielding known RGBA.
 */

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Stub `createImageBitmap` + `OffscreenCanvas` to yield a `w×h` solid color. */
function stubOffThreadDecode(
  w: number,
  h: number,
  rgba: [number, number, number, number],
): { createImageBitmap: ReturnType<typeof vi.fn>; getImageData: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  const createImageBitmapSpy = vi
    .fn()
    .mockResolvedValue({ width: w, height: h, close } as unknown as ImageBitmap);
  vi.stubGlobal('createImageBitmap', createImageBitmapSpy);

  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  const getImageData = vi.fn().mockReturnValue({ data, width: w, height: h });
  const ctx = { drawImage: vi.fn(), getImageData };
  class FakeOffscreenCanvas {
    width: number;
    height: number;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return ctx;
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  return { createImageBitmap: createImageBitmapSpy, getImageData };
}

describe('decodeToRgba (off-thread image decode)', () => {
  it('reports unavailable when createImageBitmap / OffscreenCanvas are missing', () => {
    // jsdom default — neither primitive exists.
    expect(isOffThreadDecodeAvailable()).toBe(false);
  });

  it('decodes encoded bytes off-thread (createImageBitmap) into raw RGBA', async () => {
    const { createImageBitmap: spy } = stubOffThreadDecode(2, 3, [10, 20, 30, 255]);
    expect(isOffThreadDecodeAvailable()).toBe(true);

    const decoded = await decodeToRgba(PNG_HEADER, 'image/png');

    // The decode went through createImageBitmap (the OFF-THREAD path).
    expect(spy).toHaveBeenCalledTimes(1);
    expect(decoded).not.toBeNull();
    expect(decoded!.width).toBe(2);
    expect(decoded!.height).toBe(3);
    // Raw RGBA, tightly packed (w·h·4), carrying the decoded pixels.
    expect(decoded!.rgba.length).toBe(2 * 3 * 4);
    expect(Array.from(decoded!.rgba.slice(0, 4))).toEqual([10, 20, 30, 255]);
  });

  it('downscales a source larger than the 1280 cap (kills render-thread resize)', async () => {
    // A 4096×2048 source must come back capped to 1280×640 (largest side ≤ 1280,
    // aspect preserved) so render-core never resizes a multi-megapixel native
    // raster on its render thread. Lightweight stub — assert the dims, not pixels.
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 4096, height: 2048, close } as unknown as ImageBitmap),
    );
    let drawnW = 0;
    let drawnH = 0;
    class FakeOffscreenCanvas {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return {
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
          drawImage: (_b: unknown, _x: number, _y: number, w: number, h: number) => {
            drawnW = w;
            drawnH = h;
          },
          getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1280, height: 640 }),
        };
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);

    const decoded = await decodeToRgba(PNG_HEADER, 'image/png');
    expect(decoded).not.toBeNull();
    expect(decoded!.width).toBe(1280);
    expect(decoded!.height).toBe(640);
    // The minify target was passed to drawImage (the GPU downscale), not native.
    expect([drawnW, drawnH]).toEqual([1280, 640]);
  });

  it('returns null (caller falls back to encoded) when the decode throws', async () => {
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockRejectedValue(new Error('unsupported format')),
    );
    class FakeOffscreenCanvas {
      getContext() {
        return { drawImage: vi.fn(), getImageData: vi.fn() };
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    void close;

    const decoded = await decodeToRgba(PNG_HEADER, 'image/png');
    expect(decoded).toBeNull();
  });

  it('returns null when the off-thread primitives are unavailable', async () => {
    // No stubs — jsdom has no createImageBitmap.
    const decoded = await decodeToRgba(PNG_HEADER, 'image/png');
    expect(decoded).toBeNull();
  });
});
