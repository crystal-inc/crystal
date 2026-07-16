import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  DOUBLE_CLICK_PAUSE_MS,
  DRAG_MOVE_DURATION_MS,
  LONG_PRESS_HOLD_MS,
  clickGesture,
  doubleClickGesture,
  dragGesture,
  longPressGesture,
  rightClickGesture,
} from "../../harness/core/gesture.js";
import { createInput } from "../../harness/core/input.js";
import { pointerTrace } from "./_pointerTrace.js";
import {
  CapabilityUnavailableError,
  MACOS_TARGET,
  WEB_TARGET,
} from "../../harness/core/target.js";

const POINT = { x: 140, y: 220 };
const END = { x: 260, y: 300 };

const EXPECTED_TRACES = {
  click: ["move", "down:left", "up:left"],
  doubleClick: [
    "move",
    "down:left",
    "up:left",
    "pause:50",
    "down:left",
    "up:left",
  ],
  rightClick: ["move", "down:right", "up:right"],
  drag: ["move", "down:left", "move", "up:left"],
  longPress: ["move", "down:left", "pause:600", "up:left"],
} as const;

const GESTURE_CASES = [
  { name: "click", source: clickGesture(POINT) },
  { name: "doubleClick", source: doubleClickGesture(POINT) },
  { name: "rightClick", source: rightClickGesture(POINT) },
  { name: "drag", source: dragGesture(POINT, END) },
  { name: "longPress", source: longPressGesture(POINT) },
] as const;

for (const { name, source } of GESTURE_CASES) {
  test(`${name} gesture emits its exact ordered pointer trace`, () => {
    assert.deepEqual(pointerTrace(source.actions), EXPECTED_TRACES[name]);
  });
}

test("gesture builders derive their pauses from the shared protocol constants", () => {
  assert.equal(DOUBLE_CLICK_PAUSE_MS, 50);
  assert.equal(LONG_PRESS_HOLD_MS, 600);
  assert.equal(DRAG_MOVE_DURATION_MS, 300);
  assert.deepEqual(pointerTrace(longPressGesture(POINT, 900).actions), [
    "move",
    "down:left",
    "pause:900",
    "up:left",
  ]);
});

test("drag carries the requested travel duration on its second move", () => {
  const source = dragGesture(POINT, END, 120);
  const travel = source.actions[2];
  assert.equal(travel?.type, "pointerMove");
  assert.equal(travel?.type === "pointerMove" ? travel.duration : -1, 120);
});

test("gesture sources are deeply frozen so callers cannot mutate a shared shape", () => {
  const source = doubleClickGesture(POINT);
  assert.equal(Object.isFrozen(source), true);
  assert.equal(Object.isFrozen(source.actions), true);
  assert.equal(Object.isFrozen(source.parameters), true);
});

test("pinch throws a typed capability error on a mouse-keyboard target", async () => {
  _setGlobal("browser", { isBidi: true }, false);

  for (const target of [WEB_TARGET, MACOS_TARGET]) {
    const input = createInput(target);
    await assert.rejects(
      input.pinch({ x: 100, y: 200, width: 80, height: 40 }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnavailableError);
        assert.equal(error.capability, "multiTouch");
        assert.equal(error.targetId, target.id);
        assert.equal(error.name, "CapabilityUnavailableError");
        return true;
      },
    );
  }
});
