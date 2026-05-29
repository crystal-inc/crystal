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
  SKELETON_DOT_NOISE_FREQ,
  SKELETON_DOT_SPEED,
} from '../config';
import { noise3 } from './noise';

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
 * Element dot-field value for a single grid cell at a point in time, driven by
 * organic PERLIN noise (not a sine wave). Returns `v ∈ [0, 1]`.
 *
 * `v = 0.5 + 0.5 * noise3(cellX*freq, cellY*freq, timeSec*speed)`, clamped to
 * [0, 1] (Perlin's bound keeps it inside in practice, but the clamp guards the
 * rare ±0.866 peak from lerp rounding). The `GeneratingOverlayRenderer` maps `v`
 * to each dot's radius, colour (lerp grey→pink by `v`) and alpha, so the element
 * skeleton reads as a living grey-pink cloud flowing organically rather than the
 * mechanical bands a sine field produced.
 *
 * `cellX` / `cellY` are integer grid-cell indices; `timeSec` is the flow clock
 * (frozen at a constant under reduce-motion → a static cloud). Pure and
 * deterministic (the noise permutation is fixed). Non-finite inputs collapse to
 * the noise of 0 via `noise3`'s own guard.
 */
export function dotFieldValue(cellX: number, cellY: number, timeSec: number): number {
  const n = noise3(
    cellX * SKELETON_DOT_NOISE_FREQ,
    cellY * SKELETON_DOT_NOISE_FREQ,
    timeSec * SKELETON_DOT_SPEED,
  );
  const v = 0.5 + 0.5 * n;
  return v < 0 ? 0 : v > 1 ? 1 : v;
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
