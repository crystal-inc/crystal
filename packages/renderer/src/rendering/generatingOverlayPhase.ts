// packages/renderer/src/rendering/generatingOverlayPhase.ts
//
// Pure phase math for the "generating" ghost-frame overlay. Kept separate from
// the PixiJS renderer so the animation curve can be unit-tested without a GPU
// context. `GeneratingOverlayRenderer` accumulates elapsed ms across `tick`s
// and feeds it here each frame.

import {
  GENERATING_PULSE_PERIOD_MS,
  GENERATING_PULSE_MIN_ALPHA,
  GENERATING_PULSE_MAX_ALPHA,
  GENERATING_SHIMMER_PERIOD_MS,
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
 * - Shimmer offset is a linear sawtooth in [0, 1) over the shimmer period,
 *   used to scroll a tiling gradient across the frame.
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
