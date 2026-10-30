import type { WorkSurfaceTopExtension } from '@/shared/app-shell/components/work-surface-frame/contour';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';

// 30px active control (the ordinary tab height) + 6px connector; the painted
// surface adds a 1px lap.
const CONNECTED_PAGE_TAB_HEIGHT = 36;
const CONNECTED_PAGE_TAB_SHOULDER_RADIUS = 12;
const CONNECTED_PAGE_TAB_TOP_RADIUS = 12;

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type PageTabWorkSurfaceCutout = Omit<
  WorkSurfaceTopExtension,
  'frameWidth' | 'frameHeight' | 'viewport'
>;

export function measurePageTabWorkSurfaceCutout(
  tabRect: RectLike,
  frameRect: RectLike,
): PageTabWorkSurfaceCutout | null {
  if (
    tabRect.width <= 0 ||
    tabRect.height <= 0 ||
    frameRect.width <= 0 ||
    frameRect.height <= 0
  ) {
    return null;
  }

  return {
    left: tabRect.left - frameRect.left,
    width: tabRect.width,
    height: CONNECTED_PAGE_TAB_HEIGHT,
    shoulderRadius: CONNECTED_PAGE_TAB_SHOULDER_RADIUS,
    topRadius: CONNECTED_PAGE_TAB_TOP_RADIUS,
  };
}

/**
 * `frameCornerRadius` is the frame's OUTER corner radius — larger than the
 * standard one while the frame holds split panes — since a tab's shoulder has
 * to clear whichever corner the frame actually draws. The optional viewport
 * records the tab strip's visible interval for paint clipping. It never
 * changes the connected state just because a tab is partially scrolled out.
 */
export function resolvePageTabWorkSurfaceCutout(
  cutout: PageTabWorkSurfaceCutout | null,
  frameRect: Pick<RectLike, 'width' | 'height'>,
  frameCornerRadius: number = WORK_SURFACE_CORNER_RADIUS,
  viewport?: Pick<RectLike, 'left' | 'width'> & {
    fadeLeft?: number;
    fadeRight?: number;
  },
): WorkSurfaceTopExtension | null {
  if (!cutout || frameRect.width <= 0 || frameRect.height <= 0) return null;

  const right = cutout.left + cutout.width;
  const safeLeft =
    WORK_SURFACE_GUTTER + frameCornerRadius + cutout.shoulderRadius;
  const safeRight =
    frameRect.width -
    WORK_SURFACE_GUTTER -
    frameCornerRadius -
    cutout.shoulderRadius;

  if (cutout.left < safeLeft || right > safeRight) return null;

  return {
    ...cutout,
    ...(viewport
      ? {
          viewport: {
            left: viewport.left,
            right: viewport.left + viewport.width,
            fadeLeft: viewport.fadeLeft,
            fadeRight: viewport.fadeRight,
          },
        }
      : {}),
    frameWidth: frameRect.width,
    frameHeight: frameRect.height,
  };
}

export function resolvePageTabWorkSurfaceExtension(
  tabRect: RectLike,
  frameRect: RectLike,
): WorkSurfaceTopExtension | null {
  return resolvePageTabWorkSurfaceCutout(
    measurePageTabWorkSurfaceCutout(tabRect, frameRect),
    frameRect,
  );
}
