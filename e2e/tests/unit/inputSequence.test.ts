import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  compileInputSequence,
  encodeKey,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  tick,
  type PointerButton,
  wheelScroll,
} from "../../harness/core/inputSequence.js";

const W3C_KEY = Object.freeze({
  Alt: "\uE00A",
  Control: "\uE009",
  Meta: "\uE03D",
  Shift: "\uE008",
  Space: "\uE00D",
  Enter: "\uE007",
  Tab: "\uE004",
  Escape: "\uE00C",
  Backspace: "\uE003",
  Delete: "\uE017",
  ArrowLeft: "\uE012",
  ArrowRight: "\uE014",
  ArrowUp: "\uE013",
  ArrowDown: "\uE015",
});

test("keeps the pure sequence compiler independent of driver packages", () => {
  const source = readFileSync(
    new URL("../../harness/core/inputSequence.ts", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(source, /from ["']webdriverio["']/);
});

test("encodes every supported named key and lowercases alphanumeric keys", () => {
  assert.deepEqual(
    [
      "Alt",
      "Control",
      "Meta",
      "Shift",
      "Space",
      "Enter",
      "Tab",
      "Escape",
      "Backspace",
      "Delete",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
    ].map(encodeKey),
    [
      W3C_KEY.Alt,
      W3C_KEY.Control,
      W3C_KEY.Meta,
      W3C_KEY.Shift,
      W3C_KEY.Space,
      W3C_KEY.Enter,
      W3C_KEY.Tab,
      W3C_KEY.Escape,
      W3C_KEY.Backspace,
      W3C_KEY.Delete,
      W3C_KEY.ArrowLeft,
      W3C_KEY.ArrowRight,
      W3C_KEY.ArrowUp,
      W3C_KEY.ArrowDown,
    ],
  );
  assert.equal(encodeKey("A"), "a");
  assert.equal(encodeKey("7"), "7");
  assert.throws(() => encodeKey("Hyper"), /unsupported key/i);
  assert.throws(() => encodeKey("ab"), /unsupported key/i);
});

test("compiles a synchronized Shift-drag with padded protocol sources", () => {
  const sequence = compileInputSequence("shift-drag", [
    tick(keyDown("Shift"), pointerMove({ x: 100, y: 100 }, 120)),
    tick(pointerDown("left")),
    tick(pointerMove({ x: 300, y: 220 }, 400)),
    tick(pointerUp("left")),
    tick(keyUp("Shift")),
  ]);

  assert.equal(sequence.id, "shift-drag");
  assert.deepEqual(sequence.requiredCapabilities, ["pointer", "keyboard"]);
  assert.deepEqual(
    sequence.sources.map((source) => source.type),
    ["key", "pointer"],
  );
  assert.deepEqual(
    sequence.sources.map((source) => source.actions.length),
    [5, 5],
  );
  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: W3C_KEY.Shift },
        { type: "pause", duration: 0 },
        { type: "pause", duration: 0 },
        { type: "pause", duration: 0 },
        { type: "keyUp", value: W3C_KEY.Shift },
      ],
    },
    {
      type: "pointer",
      id: "glaze-mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        {
          type: "pointerMove",
          origin: "viewport",
          x: 100,
          y: 100,
          duration: 120,
        },
        { type: "pointerDown", button: 0 },
        {
          type: "pointerMove",
          origin: "viewport",
          x: 300,
          y: 220,
          duration: 400,
        },
        { type: "pointerUp", button: 0 },
        { type: "pause", duration: 0 },
      ],
    },
  ]);
});

test("maps physical pointer button names only in compiled protocol output", () => {
  const sequence = compileInputSequence("button-map", [
    tick(pointerDown("left")),
    tick(pointerUp("left")),
    tick(pointerDown("middle")),
    tick(pointerUp("middle")),
    tick(pointerDown("right")),
    tick(pointerUp("right")),
  ]);

  assert.deepEqual(sequence.sources[0]?.actions, [
    { type: "pointerDown", button: 0 },
    { type: "pointerUp", button: 0 },
    { type: "pointerDown", button: 1 },
    { type: "pointerUp", button: 1 },
    { type: "pointerDown", button: 2 },
    { type: "pointerUp", button: 2 },
  ]);
});

test("emits key, pointer, and wheel sources in stable order with derived capabilities", () => {
  const sequence = compileInputSequence("all-devices", [
    tick(
      keyDown("A"),
      pointerMove({ x: 8, y: 13 }),
      wheelScroll({ x: 21, y: 34 }, 5, -8, 90),
    ),
    tick(keyUp("A")),
  ]);

  assert.deepEqual(sequence.requiredCapabilities, [
    "pointer",
    "keyboard",
    "scrollWheel",
  ]);
  assert.deepEqual(
    sequence.sources.map((source) => source.type),
    ["key", "pointer", "wheel"],
  );
  assert.deepEqual(sequence.sources[2], {
    type: "wheel",
    id: "glaze-wheel",
    actions: [
      {
        type: "scroll",
        origin: "viewport",
        x: 21,
        y: 34,
        deltaX: 5,
        deltaY: -8,
        duration: 90,
      },
      { type: "pause", duration: 0 },
    ],
  });
});

test("deeply freezes the compiled sequence snapshot", () => {
  const sequence = compileInputSequence("frozen", [
    tick(pointerMove({ x: 1, y: 2 })),
  ]);
  const pointer = sequence.sources[0];

  assert.ok(Object.isFrozen(sequence));
  assert.ok(Object.isFrozen(sequence.requiredCapabilities));
  assert.ok(Object.isFrozen(sequence.sources));
  assert.ok(Object.isFrozen(pointer));
  assert.ok(Object.isFrozen(pointer?.actions));
  assert.ok(Object.isFrozen(pointer?.actions[0]));
  if (pointer?.type === "pointer") {
    assert.ok(Object.isFrozen(pointer.parameters));
  }
});

test("rejects an empty id or sequence", () => {
  assert.throws(() => compileInputSequence("", [tick(keyDown("A"))]), /id/i);
  assert.throws(
    () => compileInputSequence("   ", [tick(keyDown("A"))]),
    /id/i,
  );
  assert.throws(() => compileInputSequence("empty", []), /empty sequence/i);
  assert.throws(
    () => compileInputSequence("empty-tick", [tick()]),
    /empty sequence/i,
  );
});

test("rejects two actions from the same logical device in one tick", () => {
  assert.throws(
    () =>
      compileInputSequence("duplicate-key-device", [
        tick(keyDown("Shift"), keyUp("Shift")),
      ]),
    /two actions.*key/i,
  );
  assert.throws(
    () =>
      compileInputSequence("duplicate-pointer-device", [
        tick(pointerDown("left"), pointerUp("left")),
      ]),
    /two actions.*pointer/i,
  );
  assert.throws(
    () =>
      compileInputSequence("duplicate-wheel-device", [
        tick(
          wheelScroll({ x: 1, y: 2 }, 0, 1),
          wheelScroll({ x: 1, y: 2 }, 0, 2),
        ),
      ]),
    /two actions.*wheel/i,
  );
});

test("rejects invalid key pressed-state transitions", () => {
  assert.throws(
    () =>
      compileInputSequence("duplicate-key-down", [
        tick(keyDown("Shift")),
        tick(keyDown("Shift")),
        tick(keyUp("Shift")),
      ]),
    /already down.*Shift/i,
  );
  assert.throws(
    () => compileInputSequence("unmatched-key-up", [tick(keyUp("Shift"))]),
    /not down.*Shift/i,
  );
  assert.throws(
    () => compileInputSequence("held-key", [tick(keyDown("Shift"))]),
    /still down.*Shift/i,
  );
  assert.throws(
    () => compileInputSequence("unknown-key", [tick(keyDown("Hyper"))]),
    /unsupported key/i,
  );
});

test("rejects invalid pointer-button pressed-state transitions", () => {
  assert.throws(
    () =>
      compileInputSequence("duplicate-button-down", [
        tick(pointerDown("left")),
        tick(pointerDown("left")),
        tick(pointerUp("left")),
      ]),
    /already down.*left/i,
  );
  assert.throws(
    () =>
      compileInputSequence("unmatched-button-up", [tick(pointerUp("right"))]),
    /not down.*right/i,
  );
  assert.throws(
    () => compileInputSequence("held-button", [tick(pointerDown("middle"))]),
    /still down.*middle/i,
  );
  assert.throws(
    () =>
      compileInputSequence("unknown-button", [
        tick(pointerDown("primary" as PointerButton)),
      ]),
    /unsupported pointer button/i,
  );
});

test("rejects invalid viewport coordinates and durations", () => {
  for (const [label, action] of [
    ["negative-x", pointerMove({ x: -1, y: 2 })],
    ["negative-y", pointerMove({ x: 1, y: -2 })],
    ["infinite-x", pointerMove({ x: Number.POSITIVE_INFINITY, y: 2 })],
    ["nan-y", pointerMove({ x: 1, y: Number.NaN })],
    ["negative-duration", pointerMove({ x: 1, y: 2 }, -1)],
    ["infinite-duration", pointerMove({ x: 1, y: 2 }, Number.POSITIVE_INFINITY)],
    ["wheel-negative-x", wheelScroll({ x: -1, y: 2 }, 0, 1)],
    ["wheel-negative-y", wheelScroll({ x: 1, y: -2 }, 0, 1)],
    ["wheel-nan-x", wheelScroll({ x: Number.NaN, y: 2 }, 0, 1)],
    ["wheel-negative-duration", wheelScroll({ x: 1, y: 2 }, 0, 1, -1)],
  ] as const) {
    assert.throws(
      () => compileInputSequence(label, [tick(action)]),
      /coordinate|duration/i,
      label,
    );
  }
});

test("rejects relative coordinates before protocol output", () => {
  const relativePoint = { x: 0.5, y: 0.5, origin: "relative" } as const;

  assert.throws(
    () =>
      compileInputSequence("relative-pointer", [
        tick(pointerMove(relativePoint)),
      ]),
    /relative coordinates/i,
  );
  assert.throws(
    () =>
      compileInputSequence("relative-wheel", [
        tick(wheelScroll(relativePoint, 0, 1)),
      ]),
    /relative coordinates/i,
  );
});

test("rejects invalid wheel deltas", () => {
  assert.throws(
    () =>
      compileInputSequence("zero-wheel", [
        tick(wheelScroll({ x: 1, y: 2 }, 0, 0)),
      ]),
    /wheel deltas.*zero/i,
  );
  assert.throws(
    () =>
      compileInputSequence("nan-wheel", [
        tick(wheelScroll({ x: 1, y: 2 }, Number.NaN, 1)),
      ]),
    /wheel delta.*finite/i,
  );
  assert.throws(
    () =>
      compileInputSequence("infinite-wheel", [
        tick(wheelScroll({ x: 1, y: 2 }, 1, Number.POSITIVE_INFINITY)),
      ]),
    /wheel delta.*finite/i,
  );
});
