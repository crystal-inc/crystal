export const CANDIDATE_RENDER_LIMITS = Object.freeze({
  maxNodes: 10_000,
  maxRoots: 32,
  maxScale: 8,
  /** Device pixels on one axis of a rendered output. */
  maxDimension: 8_192,
  /**
   * World units on one axis of a scaled viewport or root. Only a numeric guard: render-core
   * holds world coordinates as f32, and at 2^20 a world unit is still resolved to 1/16 — far
   * finer than one device pixel at any scale `maxDimension` leaves (≤ 1/128 there).
   */
  maxWorldDimension: 1_048_576,
  maxPixels: 64_000_000,
  maxOutputBytes: 64 * 1024 * 1024,
  maxResources: 512,
  maxInputResourceBytes: 64 * 1024 * 1024,
  minWallTimeMs: 1,
  defaultWallTimeMs: 10_000,
  maxWallTimeMs: 30_000,
});

export function isCandidateScaleWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= CANDIDATE_RENDER_LIMITS.maxScale
  );
}

export function isCandidateDimensionWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= CANDIDATE_RENDER_LIMITS.maxDimension
  );
}

export function isCandidateWallTimeWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value >= CANDIDATE_RENDER_LIMITS.minWallTimeMs &&
    value <= CANDIDATE_RENDER_LIMITS.maxWallTimeMs
  );
}

export function isCandidateOutputBytesWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= CANDIDATE_RENDER_LIMITS.maxOutputBytes &&
    Number.isInteger(value)
  );
}

export function isCandidateRootCountWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= CANDIDATE_RENDER_LIMITS.maxRoots &&
    Number.isInteger(value)
  );
}

export function isCandidatePixelCountWithinLimits(
  width: number,
  height: number,
): boolean {
  return (
    isCandidateDimensionWithinLimits(width) &&
    isCandidateDimensionWithinLimits(height) &&
    width <= CANDIDATE_RENDER_LIMITS.maxPixels / height
  );
}

function isCandidateWorldDimensionWithinLimits(value: number): boolean {
  return (
    typeof value === 'number' &&
    value > 0 &&
    value <= CANDIDATE_RENDER_LIMITS.maxWorldDimension
  );
}

/**
 * A world axis drawn at `scale`: what it costs is the DEVICE pixels it becomes, so a tall page at
 * a small scale is admitted. The world axis itself is only held to `maxWorldDimension`.
 */
export function isCandidateScaledDimensionWithinLimits(
  dimension: number,
  scale: number,
): boolean {
  return (
    isCandidateWorldDimensionWithinLimits(dimension) &&
    isCandidateScaleWithinLimits(scale) &&
    dimension <= CANDIDATE_RENDER_LIMITS.maxDimension / scale
  );
}

/** Both device axes within `maxDimension` and the device area within `maxPixels`. */
export function isCandidateScaledPixelCountWithinLimits(
  width: number,
  height: number,
  scale: number,
): boolean {
  if (!isCandidateScaledDimensionWithinLimits(width, scale)) return false;
  if (!isCandidateScaledDimensionWithinLimits(height, scale)) return false;
  return width <= CANDIDATE_RENDER_LIMITS.maxPixels / height / scale / scale;
}

export function isCandidateResourceBudgetWithinLimits(
  resourceCount: number,
  inputBytes: number,
): boolean {
  return (
    typeof resourceCount === 'number' &&
    typeof inputBytes === 'number' &&
    resourceCount >= 0 &&
    resourceCount <= CANDIDATE_RENDER_LIMITS.maxResources &&
    inputBytes >= 0 &&
    inputBytes <= CANDIDATE_RENDER_LIMITS.maxInputResourceBytes &&
    Number.isInteger(resourceCount) &&
    Number.isInteger(inputBytes)
  );
}
