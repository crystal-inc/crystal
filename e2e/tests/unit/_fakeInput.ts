import type {
  InputComposer,
  Point,
  PointerInput,
  Rect,
  RelativePoint,
  WheelOptions,
} from "../../harness/core/input.js";

function noopComposer(): InputComposer {
  const composer: InputComposer = {
    movePointerTo() {
      return composer;
    },
    movePointerToViewport() {
      return composer;
    },
    pointerDown() {
      return composer;
    },
    pointerUp() {
      return composer;
    },
    keyDown() {
      return composer;
    },
    keyUp() {
      return composer;
    },
    wheel() {
      return composer;
    },
    pause() {
      return composer;
    },
    async perform() {},
  };
  return composer;
}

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
    async movePointerTo() {},
    async clickBounds() {},
    async doubleClick() {},
    async rightClick() {},
    async longPress() {},
    async dragBounds() {},
    async dragBoundsBy() {},
    async dragBoundsThrough() {},
    async dragBoundsAndCancel() {},
    async wheel() {},
    async pinch() {},
    sequence: noopComposer,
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
      async movePointerTo() {},
      async clickBounds(bounds: Rect, options) {
        calls.push({ method: "clickBounds", bounds, point: options?.at });
      },
      async doubleClick() {},
      async rightClick() {},
      async longPress() {},
      async dragBounds() {},
      async dragBoundsBy(bounds: Rect, delta: Point) {
        calls.push({ method: "dragBoundsBy", bounds, delta });
      },
      async dragBoundsThrough() {},
      async dragBoundsAndCancel() {},
      async wheel(bounds: Rect, options: WheelOptions) {
        wheels.push({
          bounds,
          deltaX: options.deltaX ?? 0,
          deltaY: options.deltaY ?? 0,
          relative: options.at,
        });
      },
      async pinch() {},
      sequence: noopComposer,
    },
  };
}
