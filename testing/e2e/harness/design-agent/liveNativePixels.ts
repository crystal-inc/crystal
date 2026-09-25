import assert from 'node:assert/strict';
import { decode, type DecodedPng } from 'fast-png';

const PIXEL_TOLERANCE = 16;
const MINIMUM_CHANGED_PIXELS = 256;
const MINIMUM_SOLID_SQUARE_SIDE = 8;
const MINIMUM_RESTORED_MATCH = 0.9;

export interface NativeCanvasContentEvidence {
  readonly width: number;
  readonly height: number;
  readonly changedPixels: number;
  readonly largestChangedSquareSide: number;
  readonly restoredMatchingPixels: number | null;
  readonly restoredMatchRatio: number | null;
}

function image(bytes: Uint8Array): DecodedPng {
  const result = decode(bytes);
  assert.ok(
    result.depth === 8 && (result.channels === 3 || result.channels === 4),
    'Native PNG must contain 8-bit RGB or RGBA pixels',
  );
  assert.ok(
    result.width * result.height <= 4_500_000,
    'Native PNG must remain within the bounded capture',
  );
  return result;
}

function sameExtent(left: DecodedPng, right: DecodedPng): void {
  assert.ok(
    left.width === right.width && left.height === right.height,
    'Native canvas dimensions must remain consistent',
  );
}

function differs(left: DecodedPng, right: DecodedPng, pixel: number): boolean {
  for (let channel = 0; channel < 4; channel += 1) {
    const leftValue =
      channel < left.channels
        ? left.data[pixel * left.channels + channel]!
        : 255;
    const rightValue =
      channel < right.channels
        ? right.data[pixel * right.channels + channel]!
        : 255;
    if (Math.abs(leftValue - rightValue) > PIXEL_TOLERANCE) return true;
  }
  return false;
}

/** Proves actual native content and reload consistency, not a backend node hash. */
export function assertNativeCanvasContent(
  emptyPng: Uint8Array,
  savedPng: Uint8Array,
  reloadedPng?: Uint8Array,
): NativeCanvasContentEvidence {
  const empty = image(emptyPng);
  const saved = image(savedPng);
  const reloaded = reloadedPng === undefined ? null : image(reloadedPng);
  sameExtent(empty, saved);
  if (reloaded !== null) sameExtent(saved, reloaded);
  let changedPixels = 0;
  let largestChangedSquareSide = 0;
  let restoredMatchingPixels = 0;
  let previous = new Uint16Array(saved.width + 1);
  let current = new Uint16Array(saved.width + 1);
  for (let y = 0; y < saved.height; y += 1) {
    current.fill(0);
    for (let x = 0; x < saved.width; x += 1) {
      const pixel = y * saved.width + x;
      if (!differs(empty, saved, pixel)) continue;
      changedPixels += 1;
      // Fine grid lines, dots and selection outlines cannot provide a solid 8×8
      // changed area. Require filled content as well as a substantial pixel count.
      const side = 1 + Math.min(current[x]!, previous[x]!, previous[x + 1]!);
      current[x + 1] = side;
      largestChangedSquareSide = Math.max(largestChangedSquareSide, side);
      if (reloaded !== null && !differs(saved, reloaded, pixel))
        restoredMatchingPixels += 1;
    }
    [previous, current] = [current, previous];
  }
  assert.ok(
    changedPixels >= MINIMUM_CHANGED_PIXELS,
    'Saved native content must visibly differ from the empty canvas',
  );
  assert.ok(
    largestChangedSquareSide >= MINIMUM_SOLID_SQUARE_SIDE,
    'Saved pixels must contain solid native content beyond grid lines',
  );
  const restoredMatchRatio =
    reloaded === null ? null : restoredMatchingPixels / changedPixels;
  if (restoredMatchRatio !== null)
    assert.ok(
      restoredMatchRatio >= MINIMUM_RESTORED_MATCH,
      'The restored native content must retain at least 90% of the saved content pixels',
    );
  return {
    width: saved.width,
    height: saved.height,
    changedPixels,
    largestChangedSquareSide,
    restoredMatchingPixels: reloaded === null ? null : restoredMatchingPixels,
    restoredMatchRatio,
  };
}
