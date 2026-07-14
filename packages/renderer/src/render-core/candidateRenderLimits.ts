/**
 * Frozen safety envelope for one isolated Experiment-0 candidate render.
 * The 64 MiB aggregate payload admits ordinary font/image bundles while still
 * staying below the engine codec's broader 128 MiB bundle ceiling. The 512
 * aggregate-entry ceiling covers the locked corpus without inheriting every
 * per-kind production maximum; the engine codec remains the per-entry/schema
 * authority.
 */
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

function isPositiveFiniteAtMost(value: number, maximum: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= maximum;
}

export function isCandidateScaleWithinLimits(value: number): boolean {
  return isPositiveFiniteAtMost(value, CANDIDATE_RENDER_LIMITS.maxScale);
}

export function isCandidateDimensionWithinLimits(value: number): boolean {
  return isPositiveFiniteAtMost(value, CANDIDATE_RENDER_LIMITS.maxDimension);
}

export function isCandidateOutputBytesWithinLimits(value: number): boolean {
  return Number.isInteger(value) && isPositiveFiniteAtMost(value, CANDIDATE_RENDER_LIMITS.maxOutputBytes);
}

export function isCandidateRootCountWithinLimits(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= CANDIDATE_RENDER_LIMITS.maxRoots;
}

export function isCandidatePixelCountWithinLimits(width: number, height: number): boolean {
  return (
    Number.isFinite(width) &&
    width > 0 &&
    Number.isFinite(height) &&
    height > 0 &&
    width <= CANDIDATE_RENDER_LIMITS.maxPixels / height
  );
}

export function isCandidateScaledDimensionWithinLimits(dimension: number, scale: number): boolean {
  return (
    Number.isFinite(dimension) &&
    dimension > 0 &&
    Number.isFinite(scale) &&
    scale > 0 &&
    dimension <= CANDIDATE_RENDER_LIMITS.maxDimension / scale
  );
}

export function isCandidateScaledPixelCountWithinLimits(
  width: number,
  height: number,
  scale: number,
): boolean {
  return (
    Number.isFinite(width) &&
    width > 0 &&
    Number.isFinite(height) &&
    height > 0 &&
    Number.isFinite(scale) &&
    scale > 0 &&
    width <= CANDIDATE_RENDER_LIMITS.maxPixels / height / scale / scale
  );
}

export function isCandidateWallTimeWithinLimits(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value >= CANDIDATE_RENDER_LIMITS.minWallTimeMs &&
    value <= CANDIDATE_RENDER_LIMITS.maxWallTimeMs
  );
}

export function isCandidateResourceBudgetWithinLimits(resourceCount: number, inputBytes: number): boolean {
  return (
    Number.isInteger(resourceCount) &&
    resourceCount >= 0 &&
    resourceCount <= CANDIDATE_RENDER_LIMITS.maxResources &&
    Number.isInteger(inputBytes) &&
    inputBytes >= 0 &&
    inputBytes <= CANDIDATE_RENDER_LIMITS.maxInputResourceBytes
  );
}
