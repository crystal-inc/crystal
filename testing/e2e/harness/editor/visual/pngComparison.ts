import { decode, encode, type DecodedPng } from 'fast-png';
import pixelmatch from 'pixelmatch';

export interface PngDecodeLimits {
  readonly maxEncodedBytes: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxPixels: number;
}

export const RETURNED_RENDER_PNG_LIMITS = Object.freeze({
  maxEncodedBytes: 4 * 1024 * 1024,
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 4096 * 4096,
} satisfies PngDecodeLimits);

const GENERAL_PNG_LIMITS = Object.freeze({
  maxEncodedBytes: 64 * 1024 * 1024,
  maxWidth: 16_384,
  maxHeight: 16_384,
  maxPixels: 64 * 1024 * 1024,
} satisfies PngDecodeLimits);

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function preflightPng(
  png: Buffer,
  label: string,
  limits: PngDecodeLimits,
): { readonly width: number; readonly height: number } {
  if (png.length > limits.maxEncodedBytes) {
    throw new Error(`${label} exceeds ${limits.maxEncodedBytes} encoded bytes`);
  }
  if (
    png.length < 24 ||
    !png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE) ||
    png.readUInt32BE(8) !== 13 ||
    png.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw new Error(`${label} is not a valid PNG`);
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width === 0 || height === 0) {
    throw new Error(`${label} must have positive safe-integer dimensions`);
  }
  if (width > limits.maxWidth || height > limits.maxHeight) {
    throw new Error(
      `${label} dimensions ${width}x${height} exceed the supported limit ${limits.maxWidth}x${limits.maxHeight}`,
    );
  }
  if (width > Math.floor(limits.maxPixels / height)) {
    throw new Error(
      `${label} dimensions ${width}x${height} exceed the supported ${limits.maxPixels}-pixel limit`,
    );
  }
  return Object.freeze({ width, height });
}

function decodePng(
  png: Buffer,
  label: string,
  limits: PngDecodeLimits = GENERAL_PNG_LIMITS,
): DecodedPng {
  const header = preflightPng(png, label, limits);
  try {
    const decoded = decode(png);
    if (decoded.width !== header.width || decoded.height !== header.height) {
      throw new Error(`${label} decoded dimensions disagree with its IHDR`);
    }
    return decoded;
  } catch (error: unknown) {
    if (error instanceof Error && error.message.startsWith(`${label} `)) {
      throw error;
    }
    throw new Error(`${label} is not a valid PNG`, { cause: error });
  }
}

/** Convert the only PNG shapes emitted by a real Mac2 element screenshot. */
function rgba8(image: DecodedPng, label: string): Uint8Array {
  if (image.palette !== undefined) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; indexed-palette PNGs are unsupported`,
    );
  }
  if (image.transparency !== undefined) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; a tRNS transparency chunk is unsupported`,
    );
  }
  if (image.depth !== 8) {
    throw new Error(
      `${label} must use 8-bit PNG channels; received depth ${image.depth}`,
    );
  }
  if (image.channels !== 3 && image.channels !== 4) {
    throw new Error(
      `${label} must be an 8-bit RGB or RGBA PNG; received ${image.channels} channels`,
    );
  }

  const channels = image.channels;
  const { data } = image;
  const pixelCount = image.width * image.height;
  if (data.length !== pixelCount * channels) {
    throw new Error(
      `${label} PNG payload length does not match its dimensions`,
    );
  }

  const rgba = new Uint8Array(pixelCount * 4);
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const source = pixel * channels;
    const destination = pixel * 4;
    rgba[destination] = data[source] ?? 0;
    rgba[destination + 1] = data[source + 1] ?? 0;
    rgba[destination + 2] = data[source + 2] ?? 0;
    rgba[destination + 3] = channels === 4 ? (data[source + 3] ?? 255) : 255;
  }
  return rgba;
}

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** Row-major, 4 bytes per pixel, always 8-bit RGBA. */
  readonly data: Uint8Array;
}

/**
 * Decode a screenshot into plain 8-bit RGBA. Shared by the baseline comparison
 * and by per-pixel canvas reads, so both consume screenshots through the SAME
 * validated conversion instead of each trusting the encoder's channel layout.
 */
export function decodeRgbaImage(png: Buffer, label: string): RgbaImage {
  const image = decodePng(png, label);
  return {
    width: image.width,
    height: image.height,
    data: rgba8(image, label),
  };
}

export function validateMacOsScreenshot(png: Buffer): void {
  rgba8(
    decodePng(png, 'Actual Mac2 canvas screenshot'),
    'Actual Mac2 canvas screenshot',
  );
}

export interface ValidatedPng {
  readonly width: number;
  readonly height: number;
}

export function validateSupportedPng(
  png: Buffer,
  label: string,
  limits: PngDecodeLimits = GENERAL_PNG_LIMITS,
): ValidatedPng {
  const decoded = decodePng(png, label, limits);
  rgba8(decoded, label);
  if (
    !Number.isSafeInteger(decoded.width) ||
    !Number.isSafeInteger(decoded.height) ||
    decoded.width <= 0 ||
    decoded.height <= 0
  ) {
    throw new Error(`${label} must have positive safe-integer dimensions`);
  }
  return Object.freeze({ width: decoded.width, height: decoded.height });
}

export interface PngComparison {
  readonly mismatch: number;
  readonly diffPng: Uint8Array;
}

export interface PngComparisonLabels {
  readonly actual: string;
  readonly baseline: string;
  readonly dimensions: string;
}

const CANVAS_LABELS: PngComparisonLabels = Object.freeze({
  actual: 'Actual Mac2 canvas screenshot',
  baseline: 'macos-metal visual baseline',
  dimensions: 'Canvas visual',
});

export const MAX_PNG_MISMATCH_PERCENT = 0.5;

export function assertPngMismatchWithinTolerance(
  subject: string,
  tag: string,
  mismatch: number,
): void {
  if (mismatch > MAX_PNG_MISMATCH_PERCENT) {
    throw new Error(
      `${subject} ${JSON.stringify(tag)} differs by ${mismatch}%; maximum is ${MAX_PNG_MISMATCH_PERCENT}%`,
    );
  }
}

export function comparePngs(
  actualPng: Buffer,
  baselinePng: Buffer,
  labels: PngComparisonLabels = CANVAS_LABELS,
): PngComparison {
  const actual = decodePng(actualPng, labels.actual);
  const baseline = decodePng(baselinePng, labels.baseline);
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    throw new Error(
      `${labels.dimensions} dimensions differ: actual ${actual.width}x${actual.height}, baseline ${baseline.width}x${baseline.height}`,
    );
  }

  const diff = new Uint8Array(actual.width * actual.height * 4);
  const differentPixels = pixelmatch(
    rgba8(actual, labels.actual),
    rgba8(baseline, labels.baseline),
    diff,
    actual.width,
    actual.height,
    { includeAA: false, threshold: 0.1 },
  );
  return {
    mismatch: (differentPixels / (actual.width * actual.height)) * 100,
    diffPng: encode({
      width: actual.width,
      height: actual.height,
      channels: 4,
      depth: 8,
      data: diff,
    }),
  };
}
