// packages/renderer/src/rendering/aiCursorTween.ts
//
// Pure tween math for the roving AI cursor overlay. Kept separate from the
// PixiJS renderer so the easing curve can be unit-tested without a GPU context.
// `AiCursorRenderer` holds the cursor's current screen position and calls
// `tweenTo(current, target, dt)` each frame to ease it toward the node the
// agent is placing.

import { AI_CURSOR_TWEEN_HALF_LIFE_MS, AI_CURSOR_SNAP_DISTANCE_PX } from '../config';

export interface CursorPoint {
  x: number;
  y: number;
}

/**
 * Frame-rate-independent exponential ease from `current` toward `target`.
 *
 * Uses a half-life model: over `AI_CURSOR_TWEEN_HALF_LIFE_MS` the remaining
 * distance halves, regardless of frame `dt`. The per-frame interpolation factor
 * is `1 - 2^(-dt / halfLife)`, so a long frame catches up the same fraction a
 * sequence of short frames would — no jitter when the loop hitches.
 *
 * - Approaches monotonically and NEVER overshoots: the factor is clamped to
 *   [0, 1], so the result is always a convex blend of current and target.
 * - Snaps to the target when within `AI_CURSOR_SNAP_DISTANCE_PX` so the cursor
 *   doesn't crawl asymptotically forever (and `arrived` flips true).
 * - `dt <= 0` (first frame / paused clock) is a no-op — returns current.
 *
 * Pure and deterministic: no time source of its own, no mutation of inputs.
 */
export function tweenTo(
  current: CursorPoint,
  target: CursorPoint,
  dt: number,
): { point: CursorPoint; arrived: boolean } {
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dist = Math.hypot(dx, dy);

  // Already there (or close enough): snap exactly, report arrival.
  if (dist <= AI_CURSOR_SNAP_DISTANCE_PX) {
    return { point: { x: target.x, y: target.y }, arrived: true };
  }

  // No time elapsed → don't move (avoids a divide-into-zero easing step).
  if (!(dt > 0)) {
    return { point: { x: current.x, y: current.y }, arrived: false };
  }

  const factor = 1 - Math.pow(2, -dt / AI_CURSOR_TWEEN_HALF_LIFE_MS);
  const clamped = factor < 0 ? 0 : factor > 1 ? 1 : factor;

  const nextX = current.x + dx * clamped;
  const nextY = current.y + dy * clamped;
  const remaining = Math.hypot(target.x - nextX, target.y - nextY);

  // If this step lands inside the snap radius, finish cleanly this frame.
  if (remaining <= AI_CURSOR_SNAP_DISTANCE_PX) {
    return { point: { x: target.x, y: target.y }, arrived: true };
  }
  return { point: { x: nextX, y: nextY }, arrived: false };
}
