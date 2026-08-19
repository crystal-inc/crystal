import type { WorkSurfaceTopExtension } from '@/shared/app-shell/components/work-surface-frame/contour';
import { RADIUS } from '@repo/ui-kit/theme/radius';
import {
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';

const CONNECTED_PAGE_TAB_HEIGHT = 36;
/* The tab's corners are the work surface's corners — it IS that surface,
   reaching up into the bar — so both read the shared step rather than a number
   of their own. `PageTab`'s CSS carries the same value; the two are pinned to
   each other by `pageTabShoulderGeometry.test.ts`. */
const CONNECTED_PAGE_TAB_SHOULDER_RADIUS = RADIUS.surface;
const CONNECTED_PAGE_TAB_TOP_RADIUS = RADIUS.surface;

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function resolvePageTabWorkSurfaceExtension(
  tabRect: RectLike,
  frameRect: RectLike,
): WorkSurfaceTopExtension | null {
  if (
    tabRect.width <= 0 ||
    tabRect.height <= 0 ||
    frameRect.width <= 0 ||
    frameRect.height <= 0
  ) {
    return null;
  }

  const left = tabRect.left - frameRect.left;
  const right = left + tabRect.width;
  const safeLeft =
    WORK_SURFACE_GUTTER +
    WORK_SURFACE_CORNER_RADIUS +
    CONNECTED_PAGE_TAB_SHOULDER_RADIUS;
  const safeRight =
    frameRect.width -
    WORK_SURFACE_GUTTER -
    WORK_SURFACE_CORNER_RADIUS -
    CONNECTED_PAGE_TAB_SHOULDER_RADIUS;

  if (left < safeLeft || right > safeRight) return null;

  return {
    frameWidth: frameRect.width,
    frameHeight: frameRect.height,
    left,
    width: tabRect.width,
    height: CONNECTED_PAGE_TAB_HEIGHT,
    shoulderRadius: CONNECTED_PAGE_TAB_SHOULDER_RADIUS,
    topRadius: CONNECTED_PAGE_TAB_TOP_RADIUS,
  };
}
