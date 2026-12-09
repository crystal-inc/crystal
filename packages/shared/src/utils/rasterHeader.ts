/** The raster formats every Crystal renderer decodes. */
export type RasterFormat = 'png' | 'jpeg' | 'gif' | 'webp';

export const RASTER_MIME_TYPE = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
} as const satisfies Record<RasterFormat, string>;

export type RasterMimeType = (typeof RASTER_MIME_TYPE)[RasterFormat];

/** What a raster image's header declares, read without decoding it. */
export interface RasterHeader {
  readonly format: RasterFormat;
  /** The width it is drawn at: a JPEG's EXIF orientation is applied. */
  readonly width: number;
  readonly height: number;
}

const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => u16le(b, at) | (b[at + 2]! << 16);
const u32be = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
const ascii = (b: Uint8Array, at: number, text: string) =>
  b.length >= at + text.length &&
  [...text].every((char, i) => b[at + i] === char.charCodeAt(0));

/**
 * The format the bytes' signature names, or `null` for anything else (HEIC,
 * AVIF, TIFF, BMP, ICO, SVG, not an image). A file name or a declared media
 * type is never consulted: either is often missing or wrong.
 */
export function sniffRasterFormat(bytes: Uint8Array): RasterFormat | null {
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG')) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'jpeg';
  if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) return 'gif';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'webp';
  return null;
}

/**
 * The format and drawn pixel size a PNG, JPEG, GIF or WebP declares in its
 * header, read without decoding it, or `null` when the bytes are none of
 * those or the header is cut short. A host checks this against its pixel
 * budget before handing bytes to a decoder; an editor sizes a new image node
 * by it.
 */
export function rasterHeaderSize(bytes: Uint8Array): RasterHeader | null {
  const format = sniffRasterFormat(bytes);
  if (format === null) return null;
  const size = READERS[format](bytes);
  return size && size.width > 0 && size.height > 0 ? { format, ...size } : null;
}

type Size = { width: number; height: number };

const READERS: Record<RasterFormat, (b: Uint8Array) => Size | null> = {
  png,
  jpeg,
  gif,
  webp,
};

/** Signature, then the IHDR chunk's width and height. */
function png(b: Uint8Array): Size | null {
  if (b.length < 24 || !ascii(b, 1, 'PNG\r\n\x1a\n')) return null;
  if (!ascii(b, 12, 'IHDR')) return null;
  return { width: u32be(b, 16), height: u32be(b, 20) };
}

/** The logical screen size. */
function gif(b: Uint8Array): Size | null {
  if (b.length < 10) return null;
  return { width: u16le(b, 6), height: u16le(b, 8) };
}

/** The first chunk: VP8X's canvas, VP8's frame or VP8L's packed size. */
function webp(b: Uint8Array): Size | null {
  if (b.length < 30) return null;
  if (ascii(b, 12, 'VP8X'))
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  if (ascii(b, 12, 'VP8 ')) {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[20] !== 0x2f) return null;
    const bits =
      (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

/**
 * Walks the marker segments to the first start-of-frame, noting the EXIF
 * orientation on the way: orientations 5–8 turn the picture a quarter, so it
 * is drawn with its width and height swapped.
 */
function jpeg(b: Uint8Array): Size | null {
  if (b.length < 4) return null;
  let turned = false;
  let at = 2;
  while (at + 9 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    // Fill bytes before a marker, and markers that carry no length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = u16be(b, at + 2);
    if (length < 2) return null;
    if (marker === 0xe1) {
      const orientation = exifOrientation(b, at + 4, at + 2 + length);
      if (orientation !== null) turned = orientation >= 5 && orientation <= 8;
    }
    // SOF0–SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      const height = u16be(b, at + 5);
      const width = u16be(b, at + 7);
      return turned ? { width: height, height: width } : { width, height };
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    at += 2 + length;
  }
  return null;
}

/** The Orientation tag (0x0112) of an APP1 Exif segment's first IFD. */
function exifOrientation(b: Uint8Array, start: number, end: number): number | null {
  if (end > b.length || !ascii(b, start, 'Exif\0\0')) return null;
  const tiff = start + 6;
  if (tiff + 8 > end) return null;
  const little = ascii(b, tiff, 'II');
  if (!little && !ascii(b, tiff, 'MM')) return null;
  const u16 = (at: number) => (little ? u16le(b, at) : u16be(b, at));
  const u32 = (at: number) =>
    little ? (u16le(b, at) | (u16le(b, at + 2) << 16)) >>> 0 : u32be(b, at);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return null;
  const count = u16(ifd);
  for (let entry = 0; entry < count; entry += 1) {
    const at = ifd + 2 + entry * 12;
    if (at + 12 > end) return null;
    if (u16(at) === 0x0112) return u16(at + 8);
  }
  return null;
}
