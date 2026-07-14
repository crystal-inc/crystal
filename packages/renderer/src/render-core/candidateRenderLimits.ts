/**
 * Frozen safety envelope for one isolated Experiment-0 candidate render.
 * The 64 MiB aggregate payload admits ordinary font/image bundles while still
 * staying below the engine codec's broader 128 MiB bundle ceiling. The 512
 * aggregate-entry ceiling covers the locked corpus without inheriting every
 * per-kind production maximum; the engine codec remains the per-entry/schema
 * authority.
 */
export const CANDIDATE_RENDER_LIMITS = Object.freeze({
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

export function isCandidateResourceBudgetWithinLimits(
  resourceCount: number,
  inputBytes: number,
): boolean {
  return (
    Number.isInteger(resourceCount) &&
    resourceCount >= 0 &&
    resourceCount <= CANDIDATE_RENDER_LIMITS.maxResources &&
    Number.isInteger(inputBytes) &&
    inputBytes >= 0 &&
    inputBytes <= CANDIDATE_RENDER_LIMITS.maxInputResourceBytes
  );
}
