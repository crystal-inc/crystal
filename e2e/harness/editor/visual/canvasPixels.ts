import { decodeRgbaImage } from './pngComparison.ts';

/** A colour actually rasterized on the canvas, 0-255 per channel. */
export interface CanvasPixel {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface ContourMaskColours {
  readonly fill: CanvasPixel;
  readonly background: CanvasPixel;
}

export interface ContourMaskDistance {
  readonly changedPixels: number;
  /** Known-colour pixels compared by the classifier; diagnostics only. */
  readonly comparedPixels: number;
  readonly totalPixels: number;
  readonly beforeForegroundPixels: number;
  readonly afterForegroundPixels: number;
  readonly beforeUnknownPixels: number;
  readonly afterUnknownPixels: number;
}

/** Changed contour area as a fraction of the complete fixed capture region. */
export function contourMaskChangeFraction(
  distance: ContourMaskDistance,
): number {
  return distance.changedPixels / distance.totalPixels;
}

export interface ContourSettlementObserver {
  /** Returns true only after every required post-release capture agrees. */
  observe(mismatch: number): boolean;
}

export function createContourSettlementObserver(
  options: Readonly<{
    maxMismatch: number;
    requiredMatchingCaptures: number;
  }>,
): ContourSettlementObserver {
  if (!Number.isFinite(options.maxMismatch) || options.maxMismatch < 0) {
    throw new Error(
      'Contour settlement mismatch must be finite and non-negative',
    );
  }
  if (
    !Number.isSafeInteger(options.requiredMatchingCaptures) ||
    options.requiredMatchingCaptures < 2
  ) {
    throw new Error('Contour settlement requires at least two captures');
  }
  let matchingCaptures = 0;
  return Object.freeze({
    observe(mismatch: number): boolean {
      if (!Number.isFinite(mismatch) || mismatch < 0) {
        throw new Error(
          'Observed contour mismatch must be finite and non-negative',
        );
      }
      if (mismatch > options.maxMismatch) {
        throw new Error(
          `Detected a post-release contour jump: mismatch ${mismatch} exceeds ${options.maxMismatch}`,
        );
      }
      matchingCaptures += 1;
      return matchingCaptures >= options.requiredMatchingCaptures;
    },
  });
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
 * The renderer background actually visible across most of a canvas capture.
 * Floating shell surfaces can cover the requested corner even though the
 * canvas continues underneath them, so a single screen coordinate is not a
 * reliable bare-canvas reference. The modal rendered RGB value is: it remains
 * sourced from the screenshot while ignoring smaller panels, shadows and
 * authored nodes.
 */
export function readDominantCanvasPixel(png: Buffer): CanvasPixel {
  const image = decodeRgbaImage(png, 'Canvas background capture');
  const counts = new Map<number, number>();
  let dominant = 0;
  let dominantCount = 0;
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const packed =
      ((image.data[offset] ?? 0) << 16) |
      ((image.data[offset + 1] ?? 0) << 8) |
      (image.data[offset + 2] ?? 0);
    const count = (counts.get(packed) ?? 0) + 1;
    counts.set(packed, count);
    if (count > dominantCount) {
      dominant = packed;
      dominantCount = count;
    }
  }
  return Object.freeze({
    r: (dominant >> 16) & 0xff,
    g: (dominant >> 8) & 0xff,
    b: dominant & 0xff,
    a: 255,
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

const MASK_BACKGROUND = 0;
const MASK_FOREGROUND = 1;
const MASK_UNKNOWN = 2;

interface KnownColourMask {
  readonly pixels: Uint8Array;
  readonly foregroundPixels: number;
  readonly unknownPixels: number;
}

function maskForKnownColours(
  data: Uint8Array,
  colours: ContourMaskColours,
): KnownColourMask {
  const knownColourSeparation = channelDistance(
    colours.fill,
    colours.background,
  );
  if (knownColourSeparation === 0) {
    throw new Error('Contour fill and background colours must differ');
  }
  // This is the largest integer radius whose two Chebyshev colour balls do
  // not overlap. It admits the fixture's antialias ramp without assigning an
  // unrelated third colour to whichever known colour happens to be nearer.
  const knownColourRadius = Math.floor((knownColourSeparation - 1) / 2);
  const pixels = new Uint8Array(data.length / 4);
  let foregroundPixels = 0;
  let unknownPixels = 0;
  for (let pixel = 0; pixel < pixels.length; pixel += 1) {
    const offset = pixel * 4;
    const colour = {
      r: data[offset] ?? 0,
      g: data[offset + 1] ?? 0,
      b: data[offset + 2] ?? 0,
      a: data[offset + 3] ?? 0,
    };
    const fillDistance = channelDistance(colour, colours.fill);
    const backgroundDistance = channelDistance(colour, colours.background);
    if (
      fillDistance <= knownColourRadius &&
      fillDistance < backgroundDistance
    ) {
      pixels[pixel] = MASK_FOREGROUND;
      foregroundPixels += 1;
    } else if (
      backgroundDistance <= knownColourRadius &&
      backgroundDistance < fillDistance
    ) {
      pixels[pixel] = MASK_BACKGROUND;
    } else {
      pixels[pixel] = MASK_UNKNOWN;
      unknownPixels += 1;
    }
  }
  return Object.freeze({ pixels, foregroundPixels, unknownPixels });
}

function hasForegroundWithinOnePixel(
  mask: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  const top = Math.max(0, y - 1);
  const bottom = Math.min(height - 1, y + 1);
  const left = Math.max(0, x - 1);
  const right = Math.min(width - 1, x + 1);
  for (let neighbourY = top; neighbourY <= bottom; neighbourY += 1) {
    for (let neighbourX = left; neighbourX <= right; neighbourX += 1) {
      if (mask[neighbourY * width + neighbourX] === MASK_FOREGROUND)
        return true;
    }
  }
  return false;
}

/**
 * Symmetric contour difference for a fixed screenshot region. Pixels are
 * classified against the fixture's known colours, then each foreground mask
 * receives one device pixel of boundary tolerance before unmatched pixels are
 * counted.
 */
export function contourMaskDistance(
  beforePng: Buffer,
  afterPng: Buffer,
  colours: ContourMaskColours,
): ContourMaskDistance {
  const before = decodeRgbaImage(beforePng, 'Before contour capture');
  const after = decodeRgbaImage(afterPng, 'After contour capture');
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error(
      `Contour captures must have the same dimensions; received ${before.width}x${before.height} and ${after.width}x${after.height}`,
    );
  }

  const beforeMask = maskForKnownColours(before.data, colours);
  const afterMask = maskForKnownColours(after.data, colours);
  const changed = new Set<number>();
  let comparedPixels = 0;
  for (let y = 0; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const index = y * before.width + x;
      if (
        beforeMask.pixels[index] === MASK_UNKNOWN ||
        afterMask.pixels[index] === MASK_UNKNOWN
      ) {
        continue;
      }
      comparedPixels += 1;
      if (
        beforeMask.pixels[index] === MASK_FOREGROUND &&
        !hasForegroundWithinOnePixel(
          afterMask.pixels,
          after.width,
          after.height,
          x,
          y,
        )
      ) {
        changed.add(index);
      }
      if (
        afterMask.pixels[index] === MASK_FOREGROUND &&
        !hasForegroundWithinOnePixel(
          beforeMask.pixels,
          before.width,
          before.height,
          x,
          y,
        )
      ) {
        changed.add(index);
      }
    }
  }
  return Object.freeze({
    changedPixels: changed.size,
    comparedPixels,
    totalPixels: before.width * before.height,
    beforeForegroundPixels: beforeMask.foregroundPixels,
    afterForegroundPixels: afterMask.foregroundPixels,
    beforeUnknownPixels: beforeMask.unknownPixels,
    afterUnknownPixels: afterMask.unknownPixels,
  });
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
