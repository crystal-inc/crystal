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
