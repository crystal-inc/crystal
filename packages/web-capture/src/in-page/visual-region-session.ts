import { isolateVisualRegion, restoreVisualRegion } from './visual-region';
import { scrollCaptureViewport } from './scroll-viewport';

export interface VisualRegionViewport {
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
}

/**
 * The first task measures the original viewport; later tasks reuse the session-owned record.
 * Each task restores the previous region and isolates the next with no layout read in between.
 * No rendering opportunity may expose the complete page between those operations:
 * showing a WebGL canvas makes Chromium synchronously read its pixels on the next frame.
 * Composed from the shared closures so both browser hosts run exactly the same style lifecycle.
 */
export const SWITCH_VISUAL_REGION_SCRIPT = `(arg) => {
  const viewport = arg.capturedViewport ?? {
    width: arg.layoutViewport ? document.documentElement.clientWidth : innerWidth,
    height: arg.layoutViewport ? document.documentElement.clientHeight : innerHeight,
    scrollX,
    scrollY,
  };
  (${restoreVisualRegion.toString()})({ savedKey: arg.savedKey });
  const offset = (${isolateVisualRegion.toString()})(arg);
  return { ...viewport, offset };
}`;

/**
 * Position a caller-planned scene before the full page becomes visible, then restore styles
 * and enforce its final scroll in the same task. Without a handoff, restore the original scroll.
 * The final scroll also handles ranges changed by restoring overflow or translated content.
 */
export const RESTORE_VISUAL_REGION_SESSION_SCRIPT = `({ savedKey, scroll, nextViewport }) => {
  try {
    if (nextViewport) (${scrollCaptureViewport.toString()})(nextViewport);
  } finally {
    try {
      (${restoreVisualRegion.toString()})({ savedKey });
    } finally {
      const target = nextViewport ?? scroll;
      if (target) (${scrollCaptureViewport.toString()})(target);
    }
  }
}`;
