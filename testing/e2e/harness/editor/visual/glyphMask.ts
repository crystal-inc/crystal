import { decode } from 'fast-png';

const MASK_WIDTH = 96;
const MASK_HEIGHT = 32;

export interface GlyphMask {
  readonly pixels: Uint8Array;
  readonly inkPixels: number;
}

/** Normalize dark glyph ink from a capture with background padding. */
export function glyphMaskFromPng(png: Buffer): GlyphMask {
  const image = decode(png);
  if (image.depth !== 8 || (image.channels !== 3 && image.channels !== 4)) {
    throw new Error('Glyph probe requires an 8-bit RGB or RGBA PNG');
  }
  // The padded corners observe the canvas behind the glyphs. Their median
  // tolerates a grid line through one corner. Preserve the original ink
  // coverage cutoff (160 on white) while scaling it to the actual background;
  // otherwise a dark canvas itself becomes a filled rectangle of "ink".
  const corners = [
    0,
    (image.width - 1) * image.channels,
    (image.height - 1) * image.width * image.channels,
    (image.width * image.height - 1) * image.channels,
  ];
  const inkCutoff = (channel: number): number =>
    ((corners
      .map((offset) => image.data[offset + channel] ?? 255)
      .sort((a, b) => a - b)[1] ?? 255) *
      160) /
    255;
  const redCutoff = inkCutoff(0);
  const greenCutoff = inkCutoff(1);
  const blueCutoff = inkCutoff(2);
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  const sourceInk: Array<readonly [number, number]> = [];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * image.channels;
      const red = image.data[offset] ?? 255;
      const green = image.data[offset + 1] ?? 255;
      const blue = image.data[offset + 2] ?? 255;
      if (red >= redCutoff && green >= greenCutoff && blue >= blueCutoff)
        continue;
      sourceInk.push([x, y]);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (sourceInk.length === 0)
    throw new Error('Glyph probe contains no dark ink');

  const sourceWidth = right - left + 1;
  const sourceHeight = bottom - top + 1;
  const pixels = new Uint8Array(MASK_WIDTH * MASK_HEIGHT);
  for (const [x, y] of sourceInk) {
    const normalizedX = Math.min(
      MASK_WIDTH - 1,
      Math.floor(((x - left) / sourceWidth) * MASK_WIDTH),
    );
    const normalizedY = Math.min(
      MASK_HEIGHT - 1,
      Math.floor(((y - top) / sourceHeight) * MASK_HEIGHT),
    );
    pixels[normalizedY * MASK_WIDTH + normalizedX] = 1;
  }
  return {
    pixels,
    inkPixels: pixels.reduce((sum, pixel) => sum + pixel, 0),
  };
}

export function glyphMaskDistance(left: GlyphMask, right: GlyphMask): number {
  if (left.pixels.length !== right.pixels.length) {
    throw new Error('Glyph masks must have equal dimensions');
  }
  let union = 0;
  let difference = 0;
  for (let index = 0; index < left.pixels.length; index += 1) {
    const a = left.pixels[index] ?? 0;
    const b = right.pixels[index] ?? 0;
    if (a || b) union += 1;
    if (a !== b) difference += 1;
  }
  if (union === 0) throw new Error('Glyph masks have no comparable ink');
  return difference / union;
}
