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
  GENERATING_APPEAR_FADE_MS,
  GENERATING_REMOVE_FADE_MS,
  SKELETON_BLOB_DRIFT_FRAC,
  SKELETON_BLOB_SPEED,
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
 * The drifting blob center for an element dot-field, as fractions `∈ [0,1]` of the
 * element's bounds (`fx` along width, `fy` along height). Returns the position of
 * the single soft "spotlight" that, in the renderer, raises each dot's radius /
 * alpha / pinkness by its gaussian falloff — the ChatGPT "Creating image" look.
 *
 * The center wanders on a slow Lissajous-ish path around the region center:
 *   fx = 0.5 + DRIFT * sin(timeSec*SPEED + phase)
 *   fy = 0.5 + DRIFT * cos(timeSec*SPEED*0.8 + phase*1.7)
 * The two axes use incommensurate rates so the path never visibly loops. `phase`
 * (per-element, derived from its id) desynchronizes blobs across elements so
 * several generating elements don't pulse in lockstep.
 *
 * `timeSec` is the flow clock (frozen at a constant under reduce-motion → a
 * static blob). Pure + deterministic. Non-finite `timeSec` collapses to 0; the
 * output always stays within `0.5 ± DRIFT` ⊂ [0,1] (DRIFT < 0.5).
 */
export function blobCenterFrac(
  timeSec: number,
  phase: number,
  driftFrac: number = SKELETON_BLOB_DRIFT_FRAC,
  speed: number = SKELETON_BLOB_SPEED,
): { fx: number; fy: number } {
  const t = Number.isFinite(timeSec) ? timeSec : 0;
  const p = Number.isFinite(phase) ? phase : 0;
  const d = Number.isFinite(driftFrac) ? driftFrac : SKELETON_BLOB_DRIFT_FRAC;
  const s = Number.isFinite(speed) ? speed : SKELETON_BLOB_SPEED;
  const fx = 0.5 + d * Math.sin(t * s + p);
  const fy = 0.5 + d * Math.cos(t * s * 0.8 + p * 1.7);
  return { fx, fy };
}

/**
 * Gaussian falloff `exp(-d² / (2σ²))` → the dot-field intensity `v ∈ (0,1]` for a
 * dot at squared-distance `d2` from the blob center, with squared sigma `sigma2`.
 * `1` at the center, decaying smoothly to ~0 far away. Guards `sigma2 ≤ 0` → 0
 * (degenerate blob = no concentration) and non-finite inputs → 0.
 */
export function gaussianFalloff(d2: number, sigma2: number): number {
  if (!(sigma2 > 0) || !Number.isFinite(d2) || d2 < 0) return 0;
  return Math.exp(-d2 / (2 * sigma2));
}

/**
 * Fade-IN applied when a marker first APPEARS, easing the ghost in instead of
 * popping. Maps elapsed-since-appear ms to an alpha multiplier rising 0 → 1 over
 * `GENERATING_APPEAR_FADE_MS` on a cosine ease-in-out.
 *
 * - `0` at t=0, `1` at t ≥ GENERATING_APPEAR_FADE_MS, monotonic in between.
 *
 * Pure + deterministic. Non-finite / negative input → 0 (just appeared).
 */
export function appearFadeAlpha(elapsedSinceAppearMs: number): number {
  const t = safeElapsed(elapsedSinceAppearMs);
  if (t >= GENERATING_APPEAR_FADE_MS) return 1;
  const progress = t / GENERATING_APPEAR_FADE_MS; // 0..1
  return (1 - Math.cos(progress * Math.PI)) / 2; // 0 → 1, ease-in-out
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
