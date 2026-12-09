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
 * Project a world-space point into screen space through the viewport
 * (scale then translate) — the exact inverse of {@link screenToWorld}.
 * Used to place screen-space chrome (selection handles, connector endpoints)
 * over their world anchors.
 */
export function worldToScreen(point: Point, viewport: ViewportState): Point {
  return {
    x: point.x * viewport.scale + viewport.x,
    y: point.y * viewport.scale + viewport.y,
  };
}

/**
 * Convert a screen-space distance (px) to a world-space distance using
 * the current viewport scale. Useful for keeping hit-test tolerances,
 * snap thresholds, and handle offsets screen-stable across zoom levels.
 */
export function screenDistanceToWorld(
  px: number,
  viewport: ViewportState,
): number {
  return px / viewport.scale;
}
