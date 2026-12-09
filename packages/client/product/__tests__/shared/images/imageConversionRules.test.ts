import { describe, expect, it } from 'vitest';
import {
  CHAT_IMAGE_FORMATS,
  DOCUMENT_IMAGE_FORMATS,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_SIDE,
  fitImageWithinLimits,
  hasTranslucentPixel,
  planImageConversion,
} from '@/shared/images/imageConversionRules';
import { rasterHeaderSize, sniffRasterFormat } from '@repo/shared';
import {
  HEIC_BYTES,
  gifHeader,
  jpegHeader,
  pngHeader,
  webpHeader,
} from './_imageBytes';

describe('image format', () => {
  it.each([
    ['png', pngHeader(640, 480), { width: 640, height: 480 }],
    ['jpeg', jpegHeader(1920, 1080), { width: 1920, height: 1080 }],
    ['gif', gifHeader(320, 200), { width: 320, height: 200 }],
    ['webp', webpHeader(4000, 3000), { width: 4000, height: 3000 }],
  ] as const)(
    'reads a %s by its signature and its header size',
    (format, bytes, size) => {
      expect(sniffRasterFormat(bytes)).toBe(format);
      expect(rasterHeaderSize(bytes)).toEqual({ format, ...size });
    },
  );

  it.each([
    ['HEIC', HEIC_BYTES],
    [
      'SVG',
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ],
    ['BMP', new Uint8Array([0x42, 0x4d, 0, 0, 0, 0])],
    ['a PNG signature cut short', new Uint8Array([0x89, 0x50, 0x4e])],
    ['nothing', new Uint8Array()],
  ])('names no format for %s', (_, bytes) => {
    expect(sniffRasterFormat(bytes)).toBeNull();
  });

  it('answers no size for a header cut short', () => {
    expect(rasterHeaderSize(pngHeader(10, 10).subarray(0, 20))).toBeNull();
    expect(rasterHeaderSize(gifHeader(10, 10).subarray(0, 8))).toBeNull();
  });
});

describe('planImageConversion', () => {
  const big = Math.ceil(Math.sqrt(MAX_IMAGE_PIXELS)) + 1;
  it.each([
    [
      'a PNG for a document',
      pngHeader(800, 600),
      DOCUMENT_IMAGE_FORMATS,
      'keep',
    ],
    [
      'a GIF for a document',
      gifHeader(800, 600),
      DOCUMENT_IMAGE_FORMATS,
      'keep',
    ],
    [
      'a WebP for a document',
      webpHeader(800, 600),
      DOCUMENT_IMAGE_FORMATS,
      'keep',
    ],
    ['a JPEG for chat', jpegHeader(800, 600), CHAT_IMAGE_FORMATS, 'keep'],
    ['a GIF for chat', gifHeader(800, 600), CHAT_IMAGE_FORMATS, 'convert'],
    ['a WebP for chat', webpHeader(800, 600), CHAT_IMAGE_FORMATS, 'convert'],
    ['a HEIC for a document', HEIC_BYTES, DOCUMENT_IMAGE_FORMATS, 'convert'],
    [
      'a PNG whose header is cut short',
      pngHeader(1, 1).subarray(0, 12),
      DOCUMENT_IMAGE_FORMATS,
      'convert',
    ],
    [
      'a PNG over the pixel cap',
      pngHeader(big, big),
      DOCUMENT_IMAGE_FORMATS,
      'convert',
    ],
    [
      'a PNG wider than a canvas',
      pngHeader(MAX_IMAGE_SIDE + 1, 10),
      DOCUMENT_IMAGE_FORMATS,
      'convert',
    ],
    [
      'a PNG exactly at the limits',
      pngHeader(16_384, 16_384),
      DOCUMENT_IMAGE_FORMATS,
      'keep',
    ],
  ] as const)('%s: %s', (_, bytes, keep, kind) => {
    expect(planImageConversion(bytes, keep).kind).toBe(kind);
  });

  it('answers the header size with a kept image', () => {
    expect(
      planImageConversion(jpegHeader(1200, 900), DOCUMENT_IMAGE_FORMATS),
    ).toEqual({
      kind: 'keep',
      format: 'jpeg',
      width: 1200,
      height: 900,
    });
  });
});

describe('fitImageWithinLimits', () => {
  it.each([
    [{ width: 4000, height: 3000 }],
    [{ width: 16_384, height: 16_384 }],
    [{ width: MAX_IMAGE_SIDE, height: 8192 }],
  ])('never scales an image within the limits (%o)', (size) => {
    expect(fitImageWithinLimits(size)).toEqual(size);
  });

  it.each([
    [{ width: 40_000, height: 30_000 }],
    [{ width: 20_000, height: 20_000 }],
    [{ width: 100_000, height: 500 }],
    [{ width: 500, height: 100_000 }],
    [{ width: 32_000, height: 16_000 }],
  ])(
    'scales an image over the limits down proportionally to fit both (%o)',
    (size) => {
      const fitted = fitImageWithinLimits(size);
      expect(fitted.width).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
      expect(fitted.height).toBeLessThanOrEqual(MAX_IMAGE_SIDE);
      expect(fitted.width * fitted.height).toBeLessThanOrEqual(
        MAX_IMAGE_PIXELS,
      );
      // Both sides scaled alike, to within the pixel each is rounded down by.
      expect(
        Math.abs(fitted.width / size.width - fitted.height / size.height),
      ).toBeLessThan(2 / Math.min(size.width, size.height));
      // As large as the limits allow: one more pixel on the binding side would break one.
      const area = (fitted.width + 1) * (fitted.height + 1);
      expect(
        fitted.width + 1 > MAX_IMAGE_SIDE ||
          fitted.height + 1 > MAX_IMAGE_SIDE ||
          area > MAX_IMAGE_PIXELS,
      ).toBe(true);
    },
  );
});

describe('hasTranslucentPixel', () => {
  const rgba = (...alphas: number[]) =>
    new Uint8ClampedArray(alphas.flatMap((alpha) => [10, 20, 30, alpha]));
  it.each([
    ['every pixel opaque', rgba(255, 255, 255), false],
    ['one pixel transparent', rgba(255, 0, 255), true],
    ['one pixel faintly translucent', rgba(255, 255, 254), true],
    ['no pixels', rgba(), false],
  ])('%s', (_, pixels, expected) => {
    expect(hasTranslucentPixel(pixels)).toBe(expected);
  });

  it('reads only alpha, not a colour channel at 0', () => {
    expect(hasTranslucentPixel(new Uint8ClampedArray([0, 0, 0, 255]))).toBe(
      false,
    );
  });
});
