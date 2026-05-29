// packages/renderer/src/rendering/generatingOverlayPhase.ts
//
// Pure fade math for the "generating" overlay (the Stitch image placeholder).
// Kept separate from the PixiJS renderer so the animation curves can be
// unit-tested without a GPU context. `GeneratingOverlayRenderer` accumulates
// elapsed ms across `tick`s and feeds it here each frame.

import { GENERATING_APPEAR_FADE_MS, GENERATING_REMOVE_FADE_MS } from '../config';

/** Finite-and-positive guard → elapsed ms (NaN / negative / Infinity collapse to 0). */
function safeElapsed(elapsedMs: number): number {
  return Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0;
}

/**
 * Fade-IN applied when a marker first APPEARS, easing the placeholder in instead
 * of popping. Maps elapsed-since-appear ms to an alpha multiplier rising 0 → 1
 * over `GENERATING_APPEAR_FADE_MS` on a cosine ease-in-out.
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
