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
  HALFTONE_SPEED,
  HALFTONE_FREQ_X,
  HALFTONE_FREQ_Y,
  HALFTONE_FREQ2_X,
  HALFTONE_FREQ2_Y,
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
 * quiet accent (the halftone is the hero), so MIN/MAX are low.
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
 * Halftone dot-wave field value for a single grid cell at a point in time.
 *
 * Combines two sine waves — a diagonal primary that flows with `+timeSec` and a
 * slower cross wave that flows with `-timeSec` — into a single 0..1 value. The
 * `GeneratingOverlayRenderer` maps this to each dot's radius (`maxR * w`),
 * colour (lerp grey→pink by `w`) and alpha (`w * intensity`), so bands of large
 * pink dots sweep across the frame while the troughs stay small + grey.
 *
 * `cellX` / `cellY` are integer grid-cell indices; `timeSec` is the wave clock
 * (frozen at a constant under reduce-motion → a static field). The output is
 * always within [0, 1] (mean of two `0.5 + 0.5*sin` terms).
 *
 * Pure and deterministic. Non-finite cell indices / time collapse to 0.
 */
export function halftoneWave(cellX: number, cellY: number, timeSec: number): number {
  const cx = Number.isFinite(cellX) ? cellX : 0;
  const cy = Number.isFinite(cellY) ? cellY : 0;
  const t = (Number.isFinite(timeSec) ? timeSec : 0) * HALFTONE_SPEED;
  const w1 = 0.5 + 0.5 * Math.sin(cx * HALFTONE_FREQ_X + cy * HALFTONE_FREQ_Y + t);
  const w2 = 0.5 + 0.5 * Math.sin(cx * HALFTONE_FREQ2_X + cy * HALFTONE_FREQ2_Y - t * 0.6);
  return (w1 + w2) / 2;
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
