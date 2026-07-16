import type {
  Point,
  PointerInput,
  Rect,
  RelativePoint,
} from "../../harness/core/input.js";

/**
 * Shared `PointerInput` fakes for the editor unit tests. Underscore-prefixed so
 * vitest/node test discovery skips it (support code, not a spec).
 *
 * - `noopPointerInput()` — every pointer method is an inert async no-op; used by
 *   tests that construct an editor harness but never assert on pointer calls.
 * - `recordingPointerInput()` — records `clickBounds`/`dragBoundsBy` (into
 *   `calls`, method-tagged) and `wheel` (into `wheels`); used by the handle and
 *   viewport tests that assert on the exact gesture the harness dispatched.
 */

export function noopPointerInput(): PointerInput {
  return {
    async clickControl() {},
    async clickBounds() {},
    async doubleClick() {},
    async rightClick() {},
    async longPress() {},
    async dragBoundsBy() {},
    async wheel() {},
    async pinch() {},
  };
}

export interface RecordedPointerCall {
  readonly method: "clickBounds" | "dragBoundsBy";
  readonly bounds: Rect;
  readonly point?: RelativePoint;
  readonly delta?: Point;
}

export interface RecordedWheelCall {
  readonly bounds: Rect;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly relative?: RelativePoint;
}

export interface RecordingPointerInput {
  readonly calls: RecordedPointerCall[];
  readonly wheels: RecordedWheelCall[];
  readonly input: PointerInput;
}

export function recordingPointerInput(): RecordingPointerInput {
  const calls: RecordedPointerCall[] = [];
  const wheels: RecordedWheelCall[] = [];
  return {
    calls,
    wheels,
    input: {
      async clickControl() {},
      async clickBounds(bounds: Rect, point?: RelativePoint) {
        calls.push({ method: "clickBounds", bounds, point });
      },
      async doubleClick() {},
      async rightClick() {},
      async longPress() {},
      async dragBoundsBy(bounds: Rect, delta: Point) {
        calls.push({ method: "dragBoundsBy", bounds, delta });
      },
      async wheel(
        bounds: Rect,
        deltaX: number,
        deltaY: number,
        relative?: RelativePoint,
      ) {
        wheels.push({ bounds, deltaX, deltaY, relative });
      },
      async pinch() {},
    },
  };
}
