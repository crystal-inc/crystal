import type { ViewportState } from '@repo/engine/geometry';
import {
  onDevicePixels,
  type useViewportStore,
} from '@/features/editor/core/stores/viewport';

/**
 * Zoom in one jump while the design point at `x`, `y` stays put.
 *
 * The camera on screen lies on whole pixels; the store keeps the fraction it
 * rounded away. A jump that enlarges many times enlarges that hidden fraction
 * too: from 1.49% to 100% it would move the picture by up to 34 pixels. Such a
 * jump starts from the camera the person sees, unless the exact one lands on
 * the same pixel. Below a doubling the fraction stays under a pixel, so the
 * exact camera is kept and a series of small steps adds up without drifting.
 */
export function zoomAtPoint(
  viewport: ReturnType<typeof useViewportStore.getState>,
  x: number,
  y: number,
  scale: number,
): void {
  const ratio = scale / viewport.scale;
  const zoomed = (camera: ViewportState) => ({
    x: x - (x - camera.x) * ratio,
    y: y - (y - camera.y) * ratio,
    scale,
  });
  const exact = zoomed(viewport.getNavigationCamera());
  if (ratio < 2) {
    viewport.setViewport(exact);
    return;
  }
  const seen = zoomed(viewport);
  const seenPixel = onDevicePixels(seen);
  const exactPixel = onDevicePixels(exact);
  viewport.setViewport({
    x: exactPixel.x === seenPixel.x ? exact.x : seen.x,
    y: exactPixel.y === seenPixel.y ? exact.y : seen.y,
    scale,
  });
}
