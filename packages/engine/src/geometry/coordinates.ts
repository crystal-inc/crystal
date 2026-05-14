import type { Point, ViewportState } from './types';

export function screenToWorld(
  clientX: number,
  clientY: number,
  viewport: ViewportState,
): Point {
  return {
    x: (clientX - viewport.x) / viewport.scale,
    y: (clientY - viewport.y) / viewport.scale,
  };
}

/**
 * Convert a screen-space distance (px) to a world-space distance using
 * the current viewport scale. Useful for keeping hit-test tolerances,
 * snap thresholds, and handle offsets screen-stable across zoom levels.
 */
export function screenDistanceToWorld(px: number, viewport: ViewportState): number {
  return px / viewport.scale;
}
