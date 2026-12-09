/** Header-only image bytes for format and size tests. */

const u32be = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const u16le = (value: number) => [value & 0xff, (value >>> 8) & 0xff];
const u24le = (value: number) => [
  value & 0xff,
  (value >>> 8) & 0xff,
  (value >>> 16) & 0xff,
];
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

export function pngHeader(
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...u32be(13),
    ...ascii('IHDR'),
    ...u32be(width),
    ...u32be(height),
    8,
    6,
    0,
    0,
    0,
  ]);
}

export function jpegHeader(
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0xff,
    0xd8,
    // An APP0 segment before the frame, as real files carry.
    0xff,
    0xe0,
    0x00,
    0x10,
    ...ascii('JFIF'),
    0,
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    0xff,
    0xc0,
    0x00,
    0x11,
    8,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
}

export function gifHeader(
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    ...ascii('GIF89a'),
    ...u16le(width),
    ...u16le(height),
    0,
    0,
    0,
  ]);
}

export function webpHeader(
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  const body = [
    ...ascii('WEBP'),
    ...ascii('VP8X'),
    10,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...u24le(width - 1),
    ...u24le(height - 1),
  ];
  return new Uint8Array([
    ...ascii('RIFF'),
    ...u16le(body.length),
    0,
    0,
    ...body,
  ]);
}

/** The signature of an ISO-BMFF HEIC file. */
export const HEIC_BYTES = new Uint8Array([
  0,
  0,
  0,
  0x18,
  ...ascii('ftypheic'),
  0,
  0,
  0,
  0,
  ...ascii('mif1heic'),
]);
