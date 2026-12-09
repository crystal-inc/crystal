import { describe, expect, it } from 'vitest';
import {
  ImageConversionError,
  convertImage,
} from '@/shared/images/convertImage';
import {
  CHAT_IMAGE_FORMATS,
  DOCUMENT_IMAGE_FIT,
  DOCUMENT_IMAGE_FORMATS,
  MAX_IMAGE_SIDE,
} from '@/shared/images/imageConversionRules';
import { sniffRasterFormat } from '@repo/shared';
import { HEIC_BYTES, pngHeader } from './_imageBytes';

/** A picture drawn in the browser and encoded as `type`. */
async function drawn(
  type: string,
  options: { translucent: boolean; width?: number; height?: number },
): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(options.width ?? 24, options.height ?? 16);
  const context = canvas.getContext('2d')!;
  context.fillStyle = options.translucent
    ? 'rgba(0, 128, 255, 0.5)'
    : '#0080ff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type });
  expect(blob.type).toBe(type);
  return new Uint8Array(await blob.arrayBuffer());
}

/** An opaque PNG of random pixels, which no encoder compresses much. */
async function noisy(
  width: number,
  height: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height);
  const pixels = new ImageData(width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = Math.random() * 256;
    pixels.data[i + 1] = Math.random() * 256;
    pixels.data[i + 2] = Math.random() * 256;
    pixels.data[i + 3] = 255;
  }
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

/** A 24-bit BMP of opaque red pixels: a format the render engine cannot decode. */
function bmp(width: number, height: number): Uint8Array<ArrayBuffer> {
  const row = Math.ceil((width * 3) / 4) * 4;
  const bytes = new Uint8Array(54 + row * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4d]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      bytes.set([0, 0, 255], 54 + y * row + x * 3);
  return bytes;
}

/** A PNG one pixel tall and wider than any canvas, every pixel opaque. */
async function widePng(width: number): Promise<Uint8Array<ArrayBuffer>> {
  const raw = new Uint8Array(1 + width * 4).fill(255);
  raw[0] = 0;
  const compressed = new Uint8Array(
    await new Response(
      new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate')),
    ).arrayBuffer(),
  );
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, width);
  new DataView(ihdr.buffer).setUint32(4, 1);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return concat(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', new Uint8Array()),
  );
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const body = concat(new TextEncoder().encode(type), data);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(body, 4);
  view.setUint32(8 + data.length, crc32(body));
  return out;
}

function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe('convertImage in a real browser', () => {
  it('keeps a kept format byte for byte', async () => {
    const png = await drawn('image/png', { translucent: false });
    const image = await convertImage(png, { keep: DOCUMENT_IMAGE_FORMATS });
    expect(image).toMatchObject({
      converted: false,
      mimeType: 'image/png',
      width: 24,
      height: 16,
    });
    expect(image.bytes).toEqual(png);
  });

  it.each([
    [
      'an opaque BMP for a document',
      'jpeg',
      () => bmp(12, 7),
      DOCUMENT_IMAGE_FORMATS,
      12,
      7,
    ],
    [
      'an opaque WebP for chat',
      'jpeg',
      () => drawn('image/webp', { translucent: false }),
      CHAT_IMAGE_FORMATS,
      24,
      16,
    ],
    [
      'a translucent WebP for chat',
      'png',
      () => drawn('image/webp', { translucent: true }),
      CHAT_IMAGE_FORMATS,
      24,
      16,
    ],
  ] as const)(
    'converts %s to a %s',
    async (_, format, make, keep, width, height) => {
      const image = await convertImage(await make(), { keep });
      expect(image.converted).toBe(true);
      expect(sniffRasterFormat(image.bytes)).toBe(format);
      expect(image.mimeType).toBe(`image/${format}`);
      expect([image.width, image.height]).toEqual([width, height]);
      const decoded = await createImageBitmap(new Blob([image.bytes]));
      expect([decoded.width, decoded.height]).toEqual([width, height]);
    },
  );

  it('scales an image wider than a canvas down to the side limit', async () => {
    const image = await convertImage(await widePng(MAX_IMAGE_SIDE + 1000), {
      keep: DOCUMENT_IMAGE_FORMATS,
    });
    expect(image).toMatchObject({
      converted: true,
      mimeType: 'image/jpeg',
      width: MAX_IMAGE_SIDE,
      height: 1,
    });
  });

  it('scales an image down until it fits a byte limit', async () => {
    const image = await convertImage(await noisy(800, 600), {
      keep: CHAT_IMAGE_FORMATS,
      fit: { ...DOCUMENT_IMAGE_FIT, maxBytes: 20_000 },
    });
    expect(image.bytes.byteLength).toBeLessThanOrEqual(20_000);
    expect(image.width).toBeLessThan(800);
    expect(image.width / image.height).toBeCloseTo(800 / 600, 1);
  });

  it('converts an image whose header names no size', async () => {
    // An icon holding a PNG: the browser reads it, the header reader does not.
    const png = await drawn('image/png', {
      translucent: false,
      width: 32,
      height: 16,
    });
    const icon = new Uint8Array(22 + png.byteLength);
    const view = new DataView(icon.buffer);
    view.setUint16(2, 1, true); // icon
    view.setUint16(4, 1, true); // one image
    icon.set([32, 16], 6);
    view.setUint16(10, 1, true);
    view.setUint16(12, 32, true);
    view.setUint32(14, png.byteLength, true);
    view.setUint32(18, 22, true);
    icon.set(png, 22);
    expect(sniffRasterFormat(icon)).toBeNull();
    const image = await convertImage(icon, { keep: DOCUMENT_IMAGE_FORMATS });
    expect(image).toMatchObject({
      converted: true,
      mimeType: 'image/jpeg',
      width: 32,
      height: 16,
    });
  });

  it('refuses, before decoding, an image declaring more than it decodes', async () => {
    // 30000 × 30000 is 900 MP: the header alone, nothing to decode.
    const failure = await convertImage(pngHeader(30_000, 30_000), {
      keep: DOCUMENT_IMAGE_FORMATS,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ImageConversionError);
    expect(failure).toMatchObject({ kind: 'too-large' });
  });

  it('rejects an image this browser cannot decode', async () => {
    const failure = await convertImage(HEIC_BYTES.slice(), {
      keep: DOCUMENT_IMAGE_FORMATS,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ImageConversionError);
    expect(failure).toMatchObject({ kind: 'unsupported-format' });
  });
});
