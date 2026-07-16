import type { Point } from "./actionTrace.js";
import type {
  InputBinding,
  InputSource,
  PinchGesture,
  PointerInputSource,
} from "./inputBinding.js";
import { CapabilityUnavailableError, type E2ETarget } from "./target.js";

/**
 * Touch input binding (Appium XCUITest / UiAutomator2, W3C touch actions).
 *
 * The SAME semantic gesture builders that drive mouse targets (`gesture.ts`:
 * click / drag / long-press / double-click / right-click) are replayed here as
 * a `pointerType: "touch"` W3C pointer sequence, so `createInput` can hand a
 * touch target the identical `Input` / `PointerInput` surface — the shared
 * editor scenarios and the `editor.node(name)` API never branch on the target.
 * A mouse "click" is a touch "tap", a mouse "drag" is a touch "drag": same
 * ordered trace, different pointer transport.
 *
 * Multi-touch (`pinch`) is implemented as a SYNCHRONIZED two-finger sequence via
 * `browser.actions([...])`; because this binding defines `pinch`, `Input.pinch`
 * works on a touch target instead of throwing `CapabilityUnavailableError`.
 *
 * There is no touch equivalent of a scroll wheel — a `wheel` source throws the
 * typed `CapabilityUnavailableError` (`scrollWheel`), the SAME shape a pinch on a
 * mouse target throws, rather than a plain `Error` or a silently-faked scroll.
 */

/** W3C pointer type for a finger contact — a real touch, not a mouse. */
const TOUCH_POINTER_TYPE = "touch" as const;

/** Distinct pointer ids for a synchronized two-finger gesture (pinch/rotate). */
const PRIMARY_FINGER_ID = "glaze-touch";
const SECONDARY_FINGER_ID = "glaze-touch-2";

/**
 * Floor applied to every touch move duration. Mirrors the native (Mac2) binding:
 * a zero-duration move is coerced to a minimal non-zero tick so the driver emits
 * a real pointer move rather than dropping it.
 */
const MIN_TOUCH_MOVE_DURATION_MS = 2;

/** Travel time of each finger during a pinch — a protocol field, not a sleep. */
export const PINCH_TRAVEL_DURATION_MS = 300;

/**
 * Half the initial finger separation for a pinch, in viewport px. The two
 * fingers start `±PINCH_START_SPREAD_PX` from the center and travel to
 * `±(PINCH_START_SPREAD_PX * scale)` — `scale > 1` spreads the fingers (zoom
 * in), `scale < 1` draws them together (zoom out).
 */
const PINCH_START_SPREAD_PX = 80;

function replayTouchPointer(
  driver: WebdriverIO.Browser,
  source: PointerInputSource,
): Promise<void> {
  const action = driver.action("pointer", {
    parameters: { pointerType: TOUCH_POINTER_TYPE },
  });

  for (const step of source.actions) {
    switch (step.type) {
      case "pointerMove":
        action.move({
          origin: step.origin,
          x: step.x,
          y: step.y,
          duration: Math.max(MIN_TOUCH_MOVE_DURATION_MS, step.duration),
        });
        break;
      case "pointerDown":
        action.down({ button: step.button });
        break;
      case "pointerUp":
        action.up({ button: step.button });
        break;
      case "pause":
        action.pause(step.duration);
        break;
    }
  }

  return action.perform();
}

function fingerContact(
  driver: WebdriverIO.Browser,
  id: string,
  start: Point,
  end: Point,
) {
  return driver
    .action("pointer", { id, parameters: { pointerType: TOUCH_POINTER_TYPE } })
    .move({
      origin: "viewport",
      x: start.x,
      y: start.y,
      duration: MIN_TOUCH_MOVE_DURATION_MS,
    })
    .down({ button: 0 })
    .move({
      origin: "viewport",
      x: end.x,
      y: end.y,
      duration: PINCH_TRAVEL_DURATION_MS,
    })
    .up({ button: 0 });
}

export function createTouchInputBinding(
  driver: WebdriverIO.Browser,
  targetId: E2ETarget["id"],
): InputBinding {
  return Object.freeze({
    async perform(source: InputSource): Promise<void> {
      switch (source.type) {
        case "key": {
          const action = driver.action("key");
          for (const step of source.actions) {
            if (step.type === "keyDown") action.down(step.value);
            else action.up(step.value);
          }
          await action.perform();
          return;
        }
        case "pointer":
          await replayTouchPointer(driver, source);
          return;
        case "wheel":
          // A finger has no scroll wheel; fail with the SAME typed capability
          // shape a mouse pinch throws (`use pinch to zoom on a touch target`).
          throw new CapabilityUnavailableError("scrollWheel", targetId);
      }
    },
    async performControlClick(source: PointerInputSource): Promise<void> {
      // A control tap is the coordinate tap the gesture already carries; the
      // touch transport has no element-scoped click command, so replay the
      // pointer sequence (elementId is redundant once coordinates are resolved).
      await replayTouchPointer(driver, source);
    },
    async pinch(gesture: PinchGesture): Promise<void> {
      const { center, scale } = gesture;
      const endSpread = Math.round(PINCH_START_SPREAD_PX * scale);

      const finger1 = fingerContact(
        driver,
        PRIMARY_FINGER_ID,
        { x: Math.round(center.x - PINCH_START_SPREAD_PX), y: center.y },
        { x: Math.round(center.x - endSpread), y: center.y },
      );
      const finger2 = fingerContact(
        driver,
        SECONDARY_FINGER_ID,
        { x: Math.round(center.x + PINCH_START_SPREAD_PX), y: center.y },
        { x: Math.round(center.x + endSpread), y: center.y },
      );

      // One synchronized multi-action drives both fingers together — the W3C
      // pinch pattern. Neither finger is `perform`ed on its own.
      await driver.actions([finger1, finger2]);
    },
  });
}
