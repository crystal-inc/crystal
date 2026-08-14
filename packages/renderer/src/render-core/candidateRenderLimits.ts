export const CANDIDATE_RENDER_LIMITS = Object.freeze({
  maxNodes: 10_000,
  maxRoots: 32,
  maxScale: 8,
  maxDimension: 8_192,
  maxPixels: 64_000_000,
  maxOutputBytes: 64 * 1024 * 1024,
  maxResources: 512,
  maxInputResourceBytes: 64 * 1024 * 1024,
  minWallTimeMs: 1,
  defaultWallTimeMs: 10_000,
  maxWallTimeMs: 30_000,
});

export function isCandidateScaleWithinLimits(value: number): boolean {
  return typeof value === 'number' && value > 0 && value <= CANDIDATE_RENDER_LIMITS.maxScale;
}

export function isCandidateDimensionWithinLimits(value: number): boolean {
  return typeof value === 'number' && value > 0 && value <= CANDIDATE_RENDER_LIMITS.maxDimension;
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

export function isCandidatePixelCountWithinLimits(width: number, height: number): boolean {
  return (
    isCandidateDimensionWithinLimits(width) &&
    isCandidateDimensionWithinLimits(height) &&
    width <= CANDIDATE_RENDER_LIMITS.maxPixels / height
  );
}

export function isCandidateScaledDimensionWithinLimits(
  dimension: number,
  scale: number,
): boolean {
  return (
    isCandidateDimensionWithinLimits(dimension) &&
    isCandidateScaleWithinLimits(scale) &&
    dimension <= CANDIDATE_RENDER_LIMITS.maxDimension / scale
  );
}

export function isCandidateScaledPixelCountWithinLimits(
  width: number,
  height: number,
  scale: number,
): boolean {
  if (!isCandidateDimensionWithinLimits(width)) return false;
  if (!isCandidateDimensionWithinLimits(height)) return false;
  if (!isCandidateScaleWithinLimits(scale)) return false;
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
