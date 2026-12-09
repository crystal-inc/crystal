import { fc } from '@fast-check/vitest';
import type { Bounds, ViewportState } from '@repo/engine/geometry';

export const framing = {
  width: 960,
  height: 600,
  fillRatio: 0.8,
  // Deliberately far above the product preset so generated scenes exercise the
  // fitted branch instead of pinning to the cap on nearly every run.
  maxScale: 100,
} as const;

const coordinate = fc.integer({
  min: -1_000_000_000_000,
  max: 1_000_000_000_000,
});
const dimension = fc.integer({ min: 0, max: 1_000_000 });
const positiveDimension = fc.integer({ min: 1, max: 1_000_000 });

/**
 * Every generated node contributes a non-zero visual axis, matching the
 * planner's deliberate exclusion of fully degenerate 0×0 bounds.
 */
export const contentRect = fc.oneof(
  fc.record({
    x: coordinate,
    y: coordinate,
    width: positiveDimension,
    height: dimension,
  }),
  fc.record({
    x: coordinate,
    y: coordinate,
    width: dimension,
    height: positiveDimension,
  }),
);

export function toScreen(
  viewport: ViewportState,
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: x * viewport.scale + viewport.x,
    y: y * viewport.scale + viewport.y,
  };
}

/**
 * A few ULPs at the largest addend: world coordinates reach ±1e12, so
 * world→screen cancellation loses precision well before a pixel does.
 */
export function screenTolerance(
  viewport: ViewportState,
  bounds: Bounds,
): number {
  const magnitude = Math.max(
    1,
    Math.abs(viewport.x),
    Math.abs(viewport.y),
    Math.abs(bounds.x * viewport.scale),
    Math.abs((bounds.x + bounds.width) * viewport.scale),
    Math.abs(bounds.y * viewport.scale),
    Math.abs((bounds.y + bounds.height) * viewport.scale),
  );
  return Number.EPSILON * magnitude * 16;
}
