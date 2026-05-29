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
  GENERATING_SETTLE_MS,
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

/**
 * Skeleton settle easing — the cross-fade that morphs an element skeleton into
 * the committed node. Maps elapsed-since-settle-start ms to an alpha multiplier
 * that falls 1 → 0 over `GENERATING_SETTLE_MS`.
 *
 * - `1` at t=0 (skeleton still fully opaque, real node hidden).
 * - `0` at t ≥ GENERATING_SETTLE_MS (skeleton gone, real node revealed).
 * - Monotonic decreasing in between (eased with a smooth cosine ease-out so the
 *   reveal doesn't snap at the end).
 *
 * Pure and deterministic. Non-finite / negative input is treated as 0 (fully
 * opaque), matching `computeGeneratingPhase`.
 */
export function settleAlpha(elapsedSinceSettleMs: number): number {
  const t = Number.isFinite(elapsedSinceSettleMs) && elapsedSinceSettleMs > 0 ? elapsedSinceSettleMs : 0;
  if (t >= GENERATING_SETTLE_MS) return 0;
  const progress = t / GENERATING_SETTLE_MS; // 0..1
  // Cosine ease-out fade: 1 at progress 0, 0 at progress 1, monotonic.
  return (Math.cos(progress * Math.PI) + 1) / 2;
}
