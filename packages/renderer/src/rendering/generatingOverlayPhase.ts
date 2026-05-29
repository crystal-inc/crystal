// packages/renderer/src/rendering/generatingOverlayPhase.ts
//
// Pure phase math for the "generating" overlay. Kept separate from the PixiJS
// renderer so the animation curve can be unit-tested without a GPU context.
// `GeneratingOverlayRenderer` accumulates elapsed ms across `tick`s and feeds
// it here each frame.

import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_SHIMMER_PERIOD_MS,
  GENERATING_REMOVE_FADE_MS,
} from '../config';

const TWO_PI = Math.PI * 2;

export interface GeneratingPhase {
  /** Border opacity, oscillating between MIN and MAX on a sine. */
  borderAlpha: number;
  /** Shimmer scroll offset in [0, 1) — wraps once per shimmer period. */
  shimmerOffset: number;
}

/**
 * Map elapsed milliseconds to the overlay's animated phase.
 *
 * - Border alpha is a sine pulse over `GENERATING_PULSE_PERIOD_MS`, mapped onto
 *   [MIN, MAX]. At t=0 it sits at the midpoint and rises.
 * - Shimmer offset is a linear sawtooth in [0, 1) over the shimmer period; used
 *   both for the frame shimmer pulse and to position the skeleton sweep band.
 *
 * Pure and deterministic — no time source of its own, no clamping needed (the
 * sine and modulo keep both outputs in range for any finite input).
 */
export function computeGeneratingPhase(elapsedMs: number): GeneratingPhase {
  const t = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;

  const pulse = (Math.sin((t / GENERATING_PULSE_PERIOD_MS) * TWO_PI) + 1) / 2; // 0..1
  const borderAlpha =
    GENERATING_PULSE_MIN_ALPHA + pulse * (GENERATING_PULSE_MAX_ALPHA - GENERATING_PULSE_MIN_ALPHA);

  const shimmerOffset = (t % GENERATING_SHIMMER_PERIOD_MS) / GENERATING_SHIMMER_PERIOD_MS; // 0..1

  return { borderAlpha, shimmerOffset };
}

/**
 * Left edge (in screen px) of the skeleton shimmer-sweep band for a given
 * shimmer offset. The band travels RIGHT → LEFT in a loop:
 *
 * - offset 0   → band starts fully off the RIGHT edge (`right + bandWidth`)
 * - offset 1   → band ends fully off the LEFT edge (`left - bandWidth`)
 *
 * So `lerp(rightStart, leftEnd, offset)` slides the band's left edge from just
 * past the right side of the shape to just past the left side. Drawing a band
 * of width `bandWidth` at this x and clipping to the shape produces a highlight
 * that sweeps across right→left and loops with the sawtooth.
 *
 * Pure and deterministic. `offset` is clamped to [0, 1] defensively.
 */
export function sweepBandX(left: number, width: number, bandWidth: number, offset: number): number {
  const o = Number.isFinite(offset) ? Math.min(1, Math.max(0, offset)) : 0;
  const right = left + width;
  const rightStart = right + bandWidth; // band fully off the right edge
  const leftEnd = left - bandWidth; // band fully off the left edge
  return rightStart + (leftEnd - rightStart) * o; // lerp right→left
}

/**
 * Quick fade-out applied when a skeleton marker is REMOVED, softening the pop
 * as the driver swaps the placeholder for the real node. Maps elapsed-since-
 * removal ms to an alpha multiplier falling 1 → 0 over `GENERATING_REMOVE_FADE_MS`.
 *
 * - `1` at t=0, `0` at t ≥ GENERATING_REMOVE_FADE_MS, monotonic in between
 *   (cosine ease-out so the reveal doesn't snap at the end).
 *
 * Pure and deterministic. Non-finite / negative input → fully opaque (t=0).
 */
export function removeFadeAlpha(elapsedSinceRemoveMs: number): number {
  const t = Number.isFinite(elapsedSinceRemoveMs) && elapsedSinceRemoveMs > 0 ? elapsedSinceRemoveMs : 0;
  if (t >= GENERATING_REMOVE_FADE_MS) return 0;
  const progress = t / GENERATING_REMOVE_FADE_MS; // 0..1
  return (Math.cos(progress * Math.PI) + 1) / 2; // 1 → 0, monotonic
}
