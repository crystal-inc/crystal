import { decode, encode, type DecodedPng } from "fast-png";
import pixelmatch from "pixelmatch";

function decodePng(png: Buffer, label: string): DecodedPng {
  try {
    return decode(png);
  } catch (error: unknown) {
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
    decodePng(png, "Actual Mac2 canvas screenshot"),
    "Actual Mac2 canvas screenshot",
  );
}

export interface PngComparison {
  readonly mismatch: number;
  readonly diffPng: Uint8Array;
}

export function comparePngs(
  actualPng: Buffer,
  baselinePng: Buffer,
): PngComparison {
  const actual = decodePng(actualPng, "Actual Mac2 canvas screenshot");
  const baseline = decodePng(baselinePng, "macos-metal visual baseline");
  if (actual.width !== baseline.width || actual.height !== baseline.height) {
    throw new Error(
      `Canvas visual dimensions differ: actual ${actual.width}x${actual.height}, baseline ${baseline.width}x${baseline.height}`,
    );
  }

  const diff = new Uint8Array(actual.width * actual.height * 4);
  const differentPixels = pixelmatch(
    rgba8(actual, "Actual Mac2 canvas screenshot"),
    rgba8(baseline, "macos-metal visual baseline"),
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
