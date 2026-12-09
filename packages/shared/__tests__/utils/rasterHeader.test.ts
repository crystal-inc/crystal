import { describe, expect, it } from 'vitest';
import {
  declaredPixelCount,
  rasterHeaderSize,
  sniffRasterFormat,
} from '../../src/utils/rasterHeader';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part,
    ),
  );
const le16 = (n: number) => [n & 0xff, n >> 8];
const le24 = (n: number) => [n & 0xff, (n >> 8) & 0xff, n >> 16];
const be16 = (n: number) => [n >> 8, n & 0xff];
const be32 = (n: number) => [
  n >>> 24,
  (n >> 16) & 0xff,
  (n >> 8) & 0xff,
  n & 0xff,
];

describe('rasterHeaderSize', () => {
  it('reads PNG, GIF, every WebP flavour and JPEG from their headers alone', () => {
    expect(
      rasterHeaderSize(
        bytes([0x89], 'PNG\r\n\x1a\n', be32(13), 'IHDR', be32(640), be32(480)),
      ),
    ).toEqual({ format: 'png', width: 640, height: 480 });
    expect(rasterHeaderSize(bytes('GIF89a', le16(320), le16(200)))).toEqual({
      format: 'gif',
      width: 320,
      height: 200,
    });
    const riff = (chunk: string, body: number[]) =>
      bytes('RIFF', [0, 0, 0, 0], 'WEBP', chunk, [0, 0, 0, 0], body);
    expect(
      rasterHeaderSize(
        riff('VP8X', [0, 0, 0, 0, ...le24(1919), ...le24(1079)]),
      ),
    ).toEqual({ format: 'webp', width: 1920, height: 1080 });
    expect(
      rasterHeaderSize(
        riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...le16(800), ...le16(600)]),
      ),
    ).toEqual({ format: 'webp', width: 800, height: 600 });
    // VP8L: 14-bit (width - 1) then 14-bit (height - 1), little-endian.
    const packed = (99 | (49 << 14)) >>> 0;
    expect(
      rasterHeaderSize(
        riff('VP8L', [
          0x2f,
          packed & 0xff,
          (packed >> 8) & 0xff,
          (packed >> 16) & 0xff,
          packed >>> 24,
          0,
          0,
          0,
          0,
          0,
        ]),
      ),
    ).toEqual({ format: 'webp', width: 100, height: 50 });
    // An APP1 segment, fill bytes, then SOF2 (progressive).
    expect(
      rasterHeaderSize(
        bytes(
          [0xff, 0xd8, 0xff, 0xe1, ...be16(6), 1, 2, 3, 4],
          [
            0xff,
            0xff,
            0xc2,
            ...be16(11),
            8,
            ...be16(300),
            ...be16(400),
            3,
            0,
            0,
            0,
          ],
        ),
      ),
    ).toEqual({ format: 'jpeg', width: 400, height: 300 });
  });

  it.each([
    ['II', 6, { width: 300, height: 400 }],
    ['MM', 8, { width: 300, height: 400 }],
    ['II', 3, { width: 400, height: 300 }],
    ['MM', 1, { width: 400, height: 300 }],
  ] as const)(
    'gives a %s JPEG with EXIF orientation %i the size it is drawn at',
    (order, orientation, size) => {
      const u16 = (n: number) => (order === 'II' ? le16(n) : be16(n));
      const u32 = (n: number) =>
        order === 'II' ? [...le16(n & 0xffff), ...le16(n >>> 16)] : be32(n);
      // TIFF header, an IFD of one entry: Orientation, SHORT, count 1.
      const tiff = [
        ...[...order].map((c) => c.charCodeAt(0)),
        ...u16(42),
        ...u32(8),
        ...u16(1),
        ...u16(0x0112),
        ...u16(3),
        ...u32(1),
        ...u16(orientation),
        0,
        0,
        ...u32(0),
      ];
      const app1 = bytes('Exif\0\0', tiff);
      expect(
        rasterHeaderSize(
          bytes(
            [0xff, 0xd8, 0xff, 0xe1, ...be16(app1.length + 2)],
            [...app1],
            [
              0xff,
              0xc0,
              ...be16(11),
              8,
              ...be16(300),
              ...be16(400),
              3,
              0,
              0,
              0,
            ],
          ),
        ),
      ).toEqual({ format: 'jpeg', ...size });
    },
  );

  it('names a format by its signature alone', () => {
    expect(sniffRasterFormat(bytes([0x89], 'PNG\r\n'))).toBe('png');
    expect(sniffRasterFormat(bytes([0xff, 0xd8, 0xff]))).toBe('jpeg');
    expect(sniffRasterFormat(bytes('GIF87a'))).toBe('gif');
    expect(sniffRasterFormat(bytes('RIFF', [0, 0, 0, 0], 'WEBP'))).toBe('webp');
    expect(sniffRasterFormat(bytes('BM', [0, 0]))).toBeNull();
  });

  it('answers null for anything it cannot read in full', () => {
    expect(rasterHeaderSize(new Uint8Array())).toBeNull();
    expect(
      rasterHeaderSize(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    expect(
      rasterHeaderSize(bytes([0x89], 'PNG\r\n\x1a\n', be32(13), 'IHDR')),
    ).toBeNull();
    expect(
      rasterHeaderSize(bytes([0xff, 0xd8, 0xff, 0xe1, ...be16(200), 1, 2])),
    ).toBeNull();
    expect(
      rasterHeaderSize(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0])),
    ).toBeNull();
    // A zero dimension is no image.
    expect(rasterHeaderSize(bytes('GIF87a', le16(0), le16(10)))).toBeNull();
  });
});

describe('declaredPixelCount', () => {
  const le32 = (n: number) => [
    ...le16(n & 0xffff),
    ...le16((n >>> 16) & 0xffff),
  ];
  const box = (type: string, body: number[]) => [
    ...be32(8 + body.length),
    ...[...type].map((c) => c.charCodeAt(0)),
    ...body,
  ];
  const ispe = (w: number, h: number) =>
    box('ispe', [0, 0, 0, 0, ...be32(w), ...be32(h)]);
  const ftyp = box(
    'ftyp',
    [...'heic'].map((c) => c.charCodeAt(0)),
  );

  it('reads the formats a browser decodes beyond the four kept ones', () => {
    // BMP: BITMAPINFOHEADER, top-down (negative height).
    expect(
      declaredPixelCount(
        bytes(
          'BM',
          new Array(12).fill(0),
          le32(40),
          le32(300),
          le32(-200 >>> 0),
          [0, 0],
        ),
      ),
    ).toBe(60_000);
    // BMP: BITMAPCOREHEADER's 16-bit sizes.
    expect(
      declaredPixelCount(
        bytes(
          'BM',
          new Array(12).fill(0),
          le32(12),
          le16(30),
          le16(20),
          new Array(6).fill(0),
        ),
      ),
    ).toBe(600);
    // TIFF, both byte orders: ImageWidth SHORT, ImageLength LONG.
    expect(
      declaredPixelCount(
        bytes(
          'II',
          le16(42),
          le32(8),
          le16(2),
          le16(256),
          le16(3),
          le32(1),
          le16(4000),
          [0, 0],
          le16(257),
          le16(4),
          le32(1),
          le32(3000),
        ),
      ),
    ).toBe(12_000_000);
    expect(
      declaredPixelCount(
        bytes(
          'MM',
          be16(42),
          be32(8),
          be16(2),
          be16(256),
          be16(3),
          be32(1),
          be16(4000),
          [0, 0],
          be16(257),
          be16(4),
          be32(1),
          be32(3000),
        ),
      ),
    ).toBe(12_000_000);
    // HEIC: a tiled photo declares its tiles and the whole; the whole counts.
    const ipco = box('ipco', [...ispe(512, 512), ...ispe(4032, 3024)]);
    const meta = box('meta', [
      0,
      0,
      0,
      0,
      ...box('hdlr', [0, 0, 0, 0]),
      ...box('iprp', ipco),
    ]);
    expect(declaredPixelCount(bytes(ftyp, meta))).toBe(4032 * 3024);
    expect(
      declaredPixelCount(
        bytes([0x89], 'PNG\r\n\x1a\n', be32(13), 'IHDR', be32(640), be32(480)),
      ),
    ).toBe(640 * 480);
  });

  it('answers null when no size can be read', () => {
    expect(declaredPixelCount(bytes(ftyp))).toBeNull();
    expect(
      declaredPixelCount(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toBeNull();
    expect(declaredPixelCount(bytes('BM', [0, 0]))).toBeNull();
    expect(declaredPixelCount(new Uint8Array())).toBeNull();
  });
});
