import type { Bounds, ViewportState, FitBoundsOptions } from './types';

/**
 * Compute the viewport state that frames `bounds` (world space) inside
 * `screen` (CSS pixels) so the bounds occupy `fillRatio` of the smaller
 * fitting axis, centered. Scale is clamped to `[minScale, maxScale]`.
 *
 * Convention: `screen = world * scale + viewport`. To center `bounds` at
 * screen-center, set `viewport.{x,y} = screen.{w,h}/2 − worldCenter * scale`.
 */
export function fitBoundsToViewport(
  bounds: Bounds,
  screen: { width: number; height: number },
  options: FitBoundsOptions = {},
): ViewportState {
  const { fillRatio = 0.8, maxScale = 2, minScale = 0.05 } = options;
  // Guard divisions below; degenerate axes fall back to a tiny epsilon so
  // `maxScale` remains the only upper cap (callers can still zoom-in fully).
  const EPSILON = 1e-6;
  const w = bounds.width > EPSILON ? bounds.width : EPSILON;
  const h = bounds.height > EPSILON ? bounds.height : EPSILON;
  const scaleX = (screen.width * fillRatio) / w;
  const scaleY = (screen.height * fillRatio) / h;
  const scale = Math.max(
    minScale,
    Math.min(maxScale, Math.min(scaleX, scaleY)),
  );
  const worldCx = bounds.x + bounds.width / 2;
  const worldCy = bounds.y + bounds.height / 2;
  return {
    x: screen.width / 2 - worldCx * scale,
    y: screen.height / 2 - worldCy * scale,
    scale,
  };
}
