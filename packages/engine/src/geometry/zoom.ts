import type { ViewportState } from './types';

/**
 * Zoom domain for the canvas viewport — the bounds, the discrete keyboard
 * ladder, and the pure point-anchored zoom math. Lives in the geometry layer
 * because zoom is viewport geometry; both the renderer (wheel/pinch) and the
 * app (keyboard) consume it. Input tuning (how a wheel delta maps to a zoom
 * factor) stays with the input handler, not here.
 */

/**
 * Hard zoom bounds (viewport scale). Ceiling 25600%; floor 1.49% — NOT a round
 * 1% on purpose. 1.49% is the furthest practical zoom-out, and it's the LARGEST
 * value that still rounds to "1%" if the level is ever shown to the user
 * (`Math.round(1.49) === 1`; 1.50% would round up to 2%). So the user sees a
 * clean "1%" floor while we keep a hair more headroom. Mirrors a typical design
 * tool's ~1.5% practical minimum.
 */
export const MIN_ZOOM = 0.0149;
export const MAX_ZOOM = 256;

/**
 * Discrete zoom levels the keyboard `+` / `-` step through. Displayed as
 * 1, 3, 6, 13, 25, 50, 100, 200, … 25600 % — the natural "halve 100% and round"
 * ladder, with the 2% rung dropped so the floor reads 1 → 3. The bottom rung is
 * `MIN_ZOOM` (1.49%, shown as 1%), so keyboard and pinch share one floor.
 */
export const ZOOM_LEVELS: readonly number[] = [
  MIN_ZOOM,
  0.03,
  0.06,
  0.13,
  0.25,
  0.5,
  1,
  2,
  4,
  8,
  16,
  32,
  64,
  128,
  256,
];

/** Clamp a scale into the allowed zoom range. */
export function clampZoom(scale: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/**
 * The next discrete zoom level strictly above (`direction === 1`) or below
 * (`direction === -1`) the current scale. Stepping from an off-ladder scale (e.g.
 * 1.37 left by a pinch) therefore lands on the neighbouring rung (2 or 1), and
 * the ends clamp to `MAX_ZOOM` / `MIN_ZOOM`.
 */
export function nextZoomLevel(current: number, direction: 1 | -1): number {
  const EPS = 1e-4;
  if (direction > 0) {
    for (const z of ZOOM_LEVELS) if (z > current + EPS) return z;
    return MAX_ZOOM;
  }
  for (let i = ZOOM_LEVELS.length - 1; i >= 0; i--) {
    const z = ZOOM_LEVELS[i];
    if (z !== undefined && z < current - EPS) return z;
  }
  return MIN_ZOOM;
}

/**
 * A viewport zoomed to `newScale` while keeping the given screen point fixed
 * (zoom-to-cursor / zoom-to-point). `screenX`/`screenY` are in the same space
 * as the viewport's `x`/`y` (canvas-local pixels). The resulting scale is
 * clamped to `[MIN_ZOOM, MAX_ZOOM]`.
 */
export function zoomViewportToPoint(
  viewport: ViewportState,
  screenX: number,
  screenY: number,
  newScale: number,
): ViewportState {
  const scale = clampZoom(newScale);
  const ratio = scale / viewport.scale;
  return {
    x: screenX - (screenX - viewport.x) * ratio,
    y: screenY - (screenY - viewport.y) * ratio,
    scale,
  };
}
