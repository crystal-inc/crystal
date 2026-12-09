import { zoomViewportToPoint, type ViewportState } from '@repo/engine/geometry';
import {
  MAX_WHEEL_DELTA,
  PAN_SPEED,
  WHEEL_LINE_HEIGHT_PX,
  ZOOM_WHEEL_COEFF,
} from '../../config';

/**
 * One wheel event, reduced to what the canvas camera reacts to. `zoom` is what
 * the platform modifier (or a trackpad pinch, which browsers report with
 * `ctrlKey`) means; `horizontal` is what Shift means. The caller decides which
 * keys those are so input routing and camera math remain separate.
 */
export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode?: number;
  readonly zoom: boolean;
  readonly horizontal: boolean;
}

/**
 * The ONE owner of canvas wheel math: the viewport patch a wheel event
 * produces. `pointer` is in canvas-local px and anchors a zoom.
 */
export function wheelToViewport(
  viewport: ViewportState,
  wheel: WheelInput,
  pointer: { readonly x: number; readonly y: number },
): Partial<ViewportState> {
  // Normalize line-mode (deltaMode === 1) deltas to px ONCE — both zoom and
  // pan below consume these, so line-reporting mice/browsers don't crawl.
  // deltaMode === 2 (page) is left as-is: no real browser emits it for wheel,
  // so handling it would be speculative.
  const unit = wheel.deltaMode === 1 ? WHEEL_LINE_HEIGHT_PX : 1;
  const deltaX = wheel.deltaX * unit;
  const deltaY = wheel.deltaY * unit;

  if (wheel.zoom) {
    // Zoom — ONE path for every device. Trackpad pinch (Mac + Win) and
    // Ctrl/Cmd+wheel all arrive here. The magnitude of deltaY carries intent:
    // pinch streams tiny deltas (smooth), a mouse notch sends a big one. Clamp
    // so a chunky notch can't overshoot while pinch stays continuous, then map
    // to an exponential factor. Anchored under the pointer.
    const clamped = Math.max(
      -MAX_WHEEL_DELTA,
      Math.min(MAX_WHEEL_DELTA, deltaY),
    );
    const factor = Math.pow(2, -clamped * ZOOM_WHEEL_COEFF);
    return zoomViewportToPoint(
      viewport,
      pointer.x,
      pointer.y,
      viewport.scale * factor,
    );
  }

  if (wheel.horizontal) {
    // Shift + scroll → horizontal pan. A mouse wheel only reports deltaY, so
    // route the active axis to X — the standard "lock to horizontal" modifier.
    // Firefox pre-swaps the axes under Shift so the delta arrives in deltaX,
    // Chrome leaves it in deltaY; `deltaX || deltaY` covers both without
    // double-counting.
    const amount = deltaX !== 0 ? deltaX : deltaY;
    return { x: viewport.x - amount * PAN_SPEED, y: viewport.y };
  }

  // Two-finger scroll or scroll wheel → pan, scaled to keep up with the gesture.
  return {
    x: viewport.x - deltaX * PAN_SPEED,
    y: viewport.y - deltaY * PAN_SPEED,
  };
}
