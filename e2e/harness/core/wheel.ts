import type { Point } from "./actionTrace.js";
import type { WheelInputSource } from "./inputBinding.js";
import { WHEEL_SCROLL_DURATION_MS } from "./motionProfile.js";

const WHEEL_ID = "glaze-wheel";

/**
 * Build a single W3C wheel `scroll` source anchored at a viewport origin. The
 * deltas are the scroll distance; both bindings replay it as a real wheel input
 * (never a JavaScript-synthesized scroll event).
 */
export function wheelSource(
  origin: Point,
  deltaX: number,
  deltaY: number,
  duration: number = WHEEL_SCROLL_DURATION_MS,
): WheelInputSource {
  return Object.freeze({
    type: "wheel",
    id: WHEEL_ID,
    actions: Object.freeze([
      Object.freeze({
        type: "scroll" as const,
        x: origin.x,
        y: origin.y,
        deltaX,
        deltaY,
        duration,
      }),
    ]),
  });
}
