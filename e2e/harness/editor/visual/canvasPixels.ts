import { decodeRgbaImage } from './pngComparison.ts';

/** A colour actually rasterized on the canvas, 0-255 per channel. */
export interface CanvasPixel {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** Where to sample, as a 0..1 fraction of the captured image. */
export interface CanvasSamplePoint {
  readonly x: number;
  readonly y: number;
}

const CENTER: CanvasSamplePoint = { x: 0.5, y: 0.5 };

function requireFraction(value: number, axis: string): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(
      `Canvas sample point ${axis} must be a 0..1 fraction of the capture`,
    );
  }
}

/**
 * The colour at `at` within a captured canvas region.
 *
 * Pairs with `canvas.captureNodePng`, which already crops a node's box out of a
 * canvas screenshot: capture decides WHAT is looked at, this decides WHERE in
 * it. Keeping the two apart means the device-pixel scaling lives in one place
 * (`cropPngToRect`) rather than being re-derived by every consumer that wants a
 * colour instead of an image.
 *
 * This is the only harness observation that answers "what is on the canvas".
 * Every other one — the accessibility mirror, the selection outline, the
 * inspector — describes the MODEL, so a node whose pixels are missing entirely
 * still reports the right name, bounds and property values.
 */
export function readCanvasPixel(
  png: Buffer,
  at: CanvasSamplePoint = CENTER,
): CanvasPixel {
  requireFraction(at.x, 'x');
  requireFraction(at.y, 'y');

  const image = decodeRgbaImage(png, 'Canvas capture');
  const x = Math.min(Math.round(at.x * image.width), image.width - 1);
  const y = Math.min(Math.round(at.y * image.height), image.height - 1);
  const offset = (y * image.width + x) * 4;
  return Object.freeze({
    r: image.data[offset] ?? 0,
    g: image.data[offset + 1] ?? 0,
    b: image.data[offset + 2] ?? 0,
    a: image.data[offset + 3] ?? 0,
  });
}

/**
 * How far apart two sampled colours are, as the largest per-channel difference.
 *
 * A distance rather than a boolean match, because both questions a pixel test
 * asks are thresholds on it — "close enough to be the same node's colour" and
 * "far enough apart to be visibly different" — and a failure has to report the
 * distance it measured. Alpha is excluded: the canvas is opaque, so alpha is
 * 255 everywhere and would only dilute the comparison.
 */
export function channelDistance(left: CanvasPixel, right: CanvasPixel): number {
  return Math.max(
    Math.abs(left.r - right.r),
    Math.abs(left.g - right.g),
    Math.abs(left.b - right.b),
  );
}

export function formatPixel(pixel: CanvasPixel): string {
  return `rgba(${pixel.r}, ${pixel.g}, ${pixel.b}, ${pixel.a})`;
}

/** A sub-rectangle of a capture, as 0..1 fractions of it. */
export interface CanvasSampleRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The darkest pixel inside a region of a captured canvas rect.
 *
 * A single sample cannot answer "is there text here": glyphs are strokes with
 * gaps between them, so one pixel lands on ink or on the fill behind it
 * depending on the font, the zoom and the device pixel ratio — none of which
 * are the contract. The darkest pixel in the box is stable under all three: ink
 * is there or it is not, and only ink is darker than the surface it sits on.
 */
export function darkestCanvasPixel(
  png: Buffer,
  region: CanvasSampleRegion,
): CanvasPixel {
  requireFraction(region.x, 'x');
  requireFraction(region.y, 'y');
  requireFraction(region.x + region.width, 'x + width');
  requireFraction(region.y + region.height, 'y + height');

  const image = decodeRgbaImage(png, 'Canvas capture');
  const left = Math.min(Math.round(region.x * image.width), image.width - 1);
  const top = Math.min(Math.round(region.y * image.height), image.height - 1);
  const right = Math.min(
    Math.round((region.x + region.width) * image.width),
    image.width,
  );
  const bottom = Math.min(
    Math.round((region.y + region.height) * image.height),
    image.height,
  );

  let darkest: CanvasPixel | null = null;
  let darkestSum = Number.POSITIVE_INFINITY;
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const offset = (y * image.width + x) * 4;
      const r = image.data[offset] ?? 0;
      const g = image.data[offset + 1] ?? 0;
      const b = image.data[offset + 2] ?? 0;
      const sum = r + g + b;
      if (sum < darkestSum) {
        darkestSum = sum;
        darkest = Object.freeze({ r, g, b, a: image.data[offset + 3] ?? 0 });
      }
    }
  }
  if (!darkest) {
    throw new Error('Canvas sample region is empty');
  }
  return darkest;
}
