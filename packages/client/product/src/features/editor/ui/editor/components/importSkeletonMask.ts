import type { CanvasAnimationImage } from '@repo/renderer';

/** Texels across the sheen; render-core samples them linearly. */
export const IMPORT_SKELETON_MASK_WIDTH = 256;
const HEIGHT = 4;

/**
 * The sheen's alpha across its width: a raised cosine, zero with a flat
 * slope at both edges, so the band has no edge anywhere and no slices.
 */
export function importSkeletonSheenAlpha(t: number): number {
  return Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 2;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A zlib stream of one stored (uncompressed) deflate block. */
function zlibStored(data: Uint8Array): Uint8Array {
  if (data.length > 0xffff) throw new Error('One stored block holds 64 KiB');
  const out = new Uint8Array(2 + 5 + data.length + 4);
  out.set([0x78, 0x01, 0x01, data.length & 255, data.length >>> 8]);
  out[5] = ~data.length & 255;
  out[6] = (~data.length >>> 8) & 255;
  out.set(data, 7);
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(out.buffer).setUint32(7 + data.length, ((b << 16) | a) >>> 0);
  return out;
}

/** White RGBA texels whose alpha follows the sheen, as a PNG. */
export function encodeImportSkeletonMask(): Uint8Array {
  const row = 1 + IMPORT_SKELETON_MASK_WIDTH * 4;
  const pixels = new Uint8Array(row * HEIGHT);
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < IMPORT_SKELETON_MASK_WIDTH; x++) {
      const at = y * row + 1 + x * 4;
      pixels.set([255, 255, 255], at);
      pixels[at + 3] = Math.round(
        255 * importSkeletonSheenAlpha((x + 0.5) / IMPORT_SKELETON_MASK_WIDTH),
      );
    }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, IMPORT_SKELETON_MASK_WIDTH);
  view.setUint32(4, HEIGHT);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlibStored(pixels)),
    chunk('IEND', new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

function dataUrl(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/png;base64,${btoa(binary)}`;
}

/**
 * The sheen's soft profile as a tinted mask: one image drawn across the band,
 * sampled linearly, instead of a stack of flat slices with visible steps.
 * Inline, so web and native load it without a request.
 */
export const importSkeletonMaskImage: CanvasAnimationImage = {
  id: 'import-skeleton-sheen',
  src: dataUrl(encodeImportSkeletonMask()),
  width: IMPORT_SKELETON_MASK_WIDTH,
  height: HEIGHT,
  padding: 0,
};
