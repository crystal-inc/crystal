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
function exifOrientation(
  b: Uint8Array,
  start: number,
  end: number,
): number | null {
  if (end > b.length || !ascii(b, start, 'Exif\0\0')) return null;
  return tiffTags(b, start + 6, end, [0x0112])?.[0] ?? null;
}

/**
 * The values of `tags` (SHORT or LONG, `null` when absent) in the first IFD of
 * the TIFF structure at `tiff`, or `null` when it is not one or is cut short.
 */
function tiffTags(
  b: Uint8Array,
  tiff: number,
  end: number,
  tags: readonly number[],
): (number | null)[] | null {
  if (tiff + 8 > end) return null;
  const little = ascii(b, tiff, 'II');
  if (!little && !ascii(b, tiff, 'MM')) return null;
  const u16 = (at: number) => (little ? u16le(b, at) : u16be(b, at));
  const u32 = (at: number) =>
    little ? (u16le(b, at) | (u16le(b, at + 2) << 16)) >>> 0 : u32be(b, at);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return null;
  const values: (number | null)[] = tags.map(() => null);
  const count = u16(ifd);
  for (let entry = 0; entry < count; entry += 1) {
    const at = ifd + 2 + entry * 12;
    if (at + 12 > end) return null;
    const index = tags.indexOf(u16(at));
    if (index !== -1)
      values[index] = u16(at + 2) === 4 ? u32(at + 8) : u16(at + 8);
  }
  return values;
}

/**
 * How many pixels an image declares it decodes to, read from its header
 * without decoding it, or `null` when the header names no size this can read.
 * It covers the formats a browser decodes: PNG, JPEG, GIF, WebP, BMP, TIFF,
 * and HEIC / HEIF / AVIF. A decoder holds this many pixels in memory, so an
 * untrusted file is checked by it before anything decodes it.
 */
export function declaredPixelCount(bytes: Uint8Array): number | null {
  const size =
    rasterHeaderSize(bytes) ?? bmp(bytes) ?? tiff(bytes) ?? heif(bytes);
  return size && size.width > 0 && size.height > 0
    ? size.width * size.height
    : null;
}

/** BMP: the DIB header's width and height (a negative height is top-down). */
function bmp(b: Uint8Array): Size | null {
  if (b.length < 26 || !ascii(b, 0, 'BM')) return null;
  const i32 = (at: number) => u16le(b, at) | (u16le(b, at + 2) << 16);
  // BITMAPCOREHEADER carries 16-bit sizes; every later header 32-bit ones.
  if (i32(14) === 12) return { width: u16le(b, 18), height: u16le(b, 20) };
  return { width: Math.abs(i32(18)), height: Math.abs(i32(22)) };
}

/** TIFF: ImageWidth (256) and ImageLength (257) of the first IFD. */
function tiff(b: Uint8Array): Size | null {
  const values = tiffTags(b, 0, b.length, [256, 257]);
  const [width, height] = values ?? [];
  return width != null && height != null ? { width, height } : null;
}

/**
 * HEIC / HEIF / AVIF: the largest image spatial extent (`ispe`) among the
 * item properties (`meta` → `iprp` → `ipco`). A tiled photo declares both its
 * tiles and the whole; the largest is the whole.
 */
function heif(b: Uint8Array): Size | null {
  if (!ascii(b, 4, 'ftyp')) return null;
  let largest: Size | null = null;
  const walk = (start: number, end: number): void => {
    let at = start;
    while (at + 8 <= end) {
      let size = u32be(b, at);
      const type = String.fromCharCode(
        b[at + 4]!,
        b[at + 5]!,
        b[at + 6]!,
        b[at + 7]!,
      );
      let header = 8;
      if (size === 1) {
        if (at + 16 > end || u32be(b, at + 8) !== 0) return;
        size = u32be(b, at + 12);
        header = 16;
      } else if (size === 0) size = end - at;
      if (size < header || at + size > end) return;
      if (type === 'meta') walk(at + header + 4, at + size);
      else if (type === 'iprp' || type === 'ipco') walk(at + header, at + size);
      else if (type === 'ispe' && header + 12 <= size) {
        const width = u32be(b, at + header + 4);
        const height = u32be(b, at + header + 8);
        if (!largest || width * height > largest.width * largest.height)
          largest = { width, height };
      }
      at += size;
    }
  };
  walk(0, b.length);
  return largest;
}
