import assert from "node:assert/strict";
import test from "node:test";

import { encodeNativePointerProgram } from "../../../../../harness/core/input/encoding/nativePointer.ts";
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  viewportPoint,
  waitTick,
  wheelScroll,
} from "../../../../../harness/core/input/program.ts";

test("encodes pointer-only programs and preserves tick checkpoints and durations", () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram("drag-through-checkpoints", [
      inputTick([pointerMove(viewportPoint(10, 20))], 40),
      inputTick([pointerDown("left")]),
      inputTick([pointerMove(viewportPoint(80, 90))], 120),
      waitTick(25),
      inputTick([pointerMove(viewportPoint(160, 180))], 240),
      inputTick([pointerUp("left")]),
    ]),
  );

  assert.deepEqual(encoded, {
    protocolVersion: 1,
    programId: "drag-through-checkpoints",
    ticks: [
      {
        durationMs: 40,
        actions: [{ type: "pointerMove", x: 10, y: 20 }],
      },
      {
        durationMs: 0,
        actions: [{ type: "pointerDown", button: "primary" }],
      },
      {
        durationMs: 120,
        actions: [{ type: "pointerMove", x: 80, y: 90 }],
      },
      { durationMs: 25, actions: [] },
      {
        durationMs: 240,
        actions: [{ type: "pointerMove", x: 160, y: 180 }],
      },
      {
        durationMs: 0,
        actions: [{ type: "pointerUp", button: "primary" }],
      },
    ],
  });
  assert.equal("requiredCapabilities" in encoded, false);
});

test("maps left, middle, and right to stable semantic native buttons", () => {
  const encoded = encodeNativePointerProgram(
    createInputProgram("all-buttons", [
      inputTick([pointerDown("left")]),
      inputTick([pointerUp("left")]),
      inputTick([pointerDown("middle")]),
      inputTick([pointerUp("middle")]),
      inputTick([pointerDown("right")]),
      inputTick([pointerUp("right")]),
    ]),
  );

  assert.deepEqual(
    encoded.ticks.flatMap((tick) =>
      tick.actions.flatMap((action) =>
        "button" in action ? [action.button] : [],
      ),
    ),
    ["primary", "primary", "auxiliary", "auxiliary", "secondary", "secondary"],
  );
});

test("rejects keyboard-only programs with a deterministic capability diagnostic", () => {
  const program = createInputProgram("keyboard-only", [
    inputTick([keyDown("A")]),
    inputTick([keyUp("A")]),
  ]);

  assert.throws(
    () => encodeNativePointerProgram(program),
    /native pointer.*unsupported capabilities: keyboard/i,
  );
});

test("rejects wheel-only programs with a deterministic capability diagnostic", () => {
  const program = createInputProgram("wheel-only", [
    inputTick([wheelScroll(viewportPoint(2, 3), 0, 20)]),
  ]);

  assert.throws(
    () => encodeNativePointerProgram(program),
    /native pointer.*unsupported capabilities: scrollWheel/i,
  );
});

test("rejects mixed-device programs and lists every unsupported capability", () => {
  const program = createInputProgram("mixed-devices", [
    inputTick([
      keyDown("Shift"),
      pointerMove(viewportPoint(10, 20)),
      wheelScroll(viewportPoint(10, 20), 0, -15),
    ]),
    inputTick([keyUp("Shift")]),
  ]);

  assert.throws(
    () => encodeNativePointerProgram(program),
    /unsupported capabilities: keyboard, scrollWheel/i,
  );
});
