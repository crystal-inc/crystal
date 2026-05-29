// packages/renderer/src/rendering/generatingOverlayPhase.ts
//
// Pure phase math for the "generating" overlay. Kept separate from the PixiJS
// renderer so the animation curves can be unit-tested without a GPU context.
// `GeneratingOverlayRenderer` accumulates elapsed ms across `tick`s and feeds
// it here each frame.

import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_REMOVE_FADE_MS,
  SKELETON_BREATHE_MIN_ALPHA,
  SKELETON_BREATHE_MAX_ALPHA,
  SKELETON_BREATHE_PERIOD_MS,
  AURORA_PEAK_ALPHA,
  AURORA_BREATHE_MIN_FRAC,
  AURORA_BREATHE_PERIOD_MS,
  AURORA_DRIFT_PERIOD_MS,
} from '../config';

const TWO_PI = Math.PI * 2;

/** Finite-and-positive guard → elapsed ms (NaN / negative / Infinity collapse to 0). */
function safeElapsed(elapsedMs: number): number {
  return Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
}

export interface GeneratingPhase {
  /** Frame-accent border opacity, oscillating between MIN and MAX on a sine. */
  borderAlpha: number;
}

/**
 * Map elapsed milliseconds to the frame-accent border phase.
 *
 * Border alpha is a sine pulse over `GENERATING_PULSE_PERIOD_MS`, mapped onto
 * [MIN, MAX]. At t=0 it sits at the midpoint and rises. The border is now a
 * quiet accent (the aurora is the hero), so MIN/MAX are low.
 *
 * Pure and deterministic — no time source of its own, no clamping needed (the
 * sine keeps the output in range for any finite input).
 */
export function computeGeneratingPhase(elapsedMs: number): GeneratingPhase {
  const t = safeElapsed(elapsedMs);
  const pulse = (Math.sin((t / GENERATING_PULSE_PERIOD_MS) * TWO_PI) + 1) / 2; // 0..1
  const borderAlpha =
    GENERATING_PULSE_MIN_ALPHA + pulse * (GENERATING_PULSE_MAX_ALPHA - GENERATING_PULSE_MIN_ALPHA);
  return { borderAlpha };
}

/**
 * Element-skeleton global-opacity breathe. Maps elapsed ms to an alpha that
 * gently oscillates between `SKELETON_BREATHE_MIN_ALPHA` and
 * `SKELETON_BREATHE_MAX_ALPHA` on a sine over `SKELETON_BREATHE_PERIOD_MS`,
 * so the clean grey reads as "loading" without any pink.
 *
 * Pure and deterministic. Always within [MIN, MAX].
 */
export function skeletonBreatheAlpha(elapsedMs: number): number {
  const t = safeElapsed(elapsedMs);
  const pulse = (Math.sin((t / SKELETON_BREATHE_PERIOD_MS) * TWO_PI) + 1) / 2; // 0..1
  return (
    SKELETON_BREATHE_MIN_ALPHA +
    pulse * (SKELETON_BREATHE_MAX_ALPHA - SKELETON_BREATHE_MIN_ALPHA)
  );
}

/**
 * Drift offset (in [-1, 1]) for an aurora blob along one axis. Each blob passes
 * a distinct `phase` (radians) and a `periodScale` (so blobs wander at slightly
 * different speeds) so the blobs don't move in lockstep. The caller multiplies
 * this normalized offset by a pixel amplitude.
 *
 * Pure, deterministic, bounded to [-1, 1] for any finite input (a sine).
 */
export function auroraDriftOffset(elapsedMs: number, phase: number, periodScale = 1): number {
  const t = safeElapsed(elapsedMs);
  const period = AURORA_DRIFT_PERIOD_MS * (periodScale || 1);
  const ph = Number.isFinite(phase) ? phase : 0;
  return Math.sin((t / period) * TWO_PI + ph);
}

/**
 * Whole-aurora breathe alpha — oscillates between `AURORA_PEAK_ALPHA × MIN_FRAC`
 * and `AURORA_PEAK_ALPHA` on a sine over `AURORA_BREATHE_PERIOD_MS`. Multiply by
 * any removal fade before drawing.
 *
 * Pure and deterministic. Always within [peak × MIN_FRAC, peak].
 */
export function auroraBreatheAlpha(elapsedMs: number): number {
  const t = safeElapsed(elapsedMs);
  const pulse = (Math.sin((t / AURORA_BREATHE_PERIOD_MS) * TWO_PI) + 1) / 2; // 0..1
  const min = AURORA_PEAK_ALPHA * AURORA_BREATHE_MIN_FRAC;
  return min + pulse * (AURORA_PEAK_ALPHA - min);
}

/**
 * Normalized aurora-radius breathe in [-1, 1] (same curve as the alpha breathe
 * but exposed as a signed swing the caller scales by a radius amplitude). Kept
 * separate from `auroraBreatheAlpha` so callers can grow/shrink the blob radius
 * independently of the global alpha.
 *
 * Pure, deterministic, bounded to [-1, 1].
 */
export function auroraBreatheRadiusSwing(elapsedMs: number): number {
  const t = safeElapsed(elapsedMs);
  return Math.sin((t / AURORA_BREATHE_PERIOD_MS) * TWO_PI);
}

/**
 * Quick fade-out applied when a marker is REMOVED, softening the pop as the
 * driver swaps the placeholder for the real node. Maps elapsed-since-removal ms
 * to an alpha multiplier falling 1 → 0 over `GENERATING_REMOVE_FADE_MS`.
 *
 * - `1` at t=0, `0` at t ≥ GENERATING_REMOVE_FADE_MS, monotonic in between
 *   (cosine ease-out so the reveal doesn't snap at the end).
 *
 * Pure and deterministic. Non-finite / negative input → fully opaque (t=0).
 */
export function removeFadeAlpha(elapsedSinceRemoveMs: number): number {
  const t = safeElapsed(elapsedSinceRemoveMs);
  if (t >= GENERATING_REMOVE_FADE_MS) return 0;
  const progress = t / GENERATING_REMOVE_FADE_MS; // 0..1
  return (Math.cos(progress * Math.PI) + 1) / 2; // 1 → 0, monotonic
}
