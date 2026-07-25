import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  compileInputProgram,
  compileInputSequence,
  encodeKey,
  keyDown,
  keyUp,
  pause,
  pointerDown,
  pointerMove,
  pointerUp,
  tick,
  type PointerButton,
  typedCharacterDown,
  typedCharacterUp,
  type ViewportPoint,
  viewportPoint,
  wheelScroll,
} from "../../../../harness/core/input/sequence.ts";
import {
  createInputProgram,
  inputTick,
  keyDown as programKeyDown,
  keyUp as programKeyUp,
  pointerDown as programPointerDown,
  pointerMove as programPointerMove,
  pointerUp as programPointerUp,
  viewportPoint as programViewportPoint,
  waitTick,
} from "../../../../harness/core/input/program.ts";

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

test("keeps the temporary sequence bridge isolated to the canonical program", () => {
  const source = readFileSync(
    new URL("../../../../harness/core/input/sequence.ts", import.meta.url),
    "utf8",
  );

  const imports = [...source.matchAll(/from "([^"]+)"/g)].map(
    ([, specifier]) => specifier,
  );
  assert.deepEqual([...new Set(imports)], ["./program.ts"]);
  assert.doesNotMatch(source, /\bimport\s*\(/);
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

test("preserves literal typed Unicode characters separately from physical keys", () => {
  const sequence = compileInputSequence("literal-characters", [
    tick(typedCharacterDown("A")),
    tick(typedCharacterUp("A")),
    tick(typedCharacterDown(" ")),
    tick(typedCharacterUp(" ")),
    tick(typedCharacterDown("/")),
    tick(typedCharacterUp("/")),
    tick(typedCharacterDown("😀")),
    tick(typedCharacterUp("😀")),
  ]);

  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: "A" },
        { type: "keyUp", value: "A" },
        { type: "keyDown", value: " " },
        { type: "keyUp", value: " " },
        { type: "keyDown", value: "/" },
        { type: "keyUp", value: "/" },
        { type: "keyDown", value: "😀" },
        { type: "keyUp", value: "😀" },
      ],
    },
  ]);
  assert.equal(encodeKey("A"), "a", "physical A remains normalized");
});

test("rejects invalid literal character payloads and cross-kind releases", () => {
  for (const [label, character] of [
    ["empty", ""],
    ["multiple", "ab"],
    ["combining-sequence", "e\u0301"],
    ["lone-high-surrogate", "\uD800"],
    ["lone-low-surrogate", "\uDC00"],
  ] as const) {
    assert.throws(
      () => compileInputSequence(label, [tick(typedCharacterDown(character))]),
      /one Unicode code point/i,
      label,
    );
  }

  assert.throws(
    () =>
      compileInputSequence("cross-kind-release", [
        tick(keyDown("A")),
        tick(typedCharacterUp("a")),
      ]),
    /different key kind/i,
  );
});

test("rejects WebDriver-reserved private-use key values as typed characters", () => {
  for (const character of ["\uE000", "\uE003", "\uE017", "\uE03D", "\uE05D"]) {
    assert.throws(
      () =>
        compileInputSequence("reserved-webdriver-key", [
          tick(typedCharacterDown(character)),
          tick(typedCharacterUp(character)),
        ]),
      /reserved WebDriver.*typed character/i,
    );
  }

  assert.deepEqual(
    compileInputSequence("literal-after-webdriver-range", [
      tick(typedCharacterDown("\uE05E")),
      tick(typedCharacterUp("\uE05E")),
    ]).sources[0]?.actions,
    [
      { type: "keyDown", value: "\uE05E" },
      { type: "keyUp", value: "\uE05E" },
    ],
  );
});

test("compiles a synchronized Shift-drag with padded protocol sources", () => {
  const sequence = compileInputSequence("shift-drag", [
    tick(keyDown("Shift"), pointerMove(viewportPoint(100, 100), 120)),
    tick(pointerDown("left")),
    tick(pointerMove(viewportPoint(300, 220), 400)),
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

test("compiles an exact protocol pause across every participating source", () => {
  const sequence = compileInputSequence("exact-pause", [
    tick(keyDown("Shift"), pointerMove(viewportPoint(10, 20))),
    tick(pause(37)),
    tick(keyUp("Shift")),
  ]);

  assert.deepEqual(sequence.sources[0]?.actions[1], {
    type: "pause",
    duration: 37,
  });
  assert.deepEqual(sequence.sources[1]?.actions[1], {
    type: "pause",
    duration: 37,
  });
  assert.throws(
    () => compileInputSequence("pause-only", [tick(pause(1))]),
    /input source/i,
  );
  for (const duration of [-1, 0.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => compileInputSequence("invalid-pause", [tick(pause(duration))]),
      /non-negative safe integer/i,
    );
  }
});

test("preserves positive canonical durations after key-only immediate ticks", () => {
  const sequence = compileInputProgram(
    createInputProgram("timed-key", [
      inputTick([programKeyDown("Shift")], 37),
      inputTick([programKeyUp("Shift")]),
    ]),
  );

  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: W3C_KEY.Shift },
        { type: "pause", duration: 37 },
        { type: "keyUp", value: W3C_KEY.Shift },
      ],
    },
  ]);
});

test("preserves positive canonical durations after pointer-button-only immediate ticks", () => {
  const sequence = compileInputProgram(
    createInputProgram("timed-pointer-button", [
      inputTick([programPointerDown("left")], 41),
      inputTick([programPointerUp("left")]),
    ]),
  );

  assert.deepEqual(sequence.sources, [
    {
      type: "pointer",
      id: "glaze-mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerDown", button: 0 },
        { type: "pause", duration: 41 },
        { type: "pointerUp", button: 0 },
      ],
    },
  ]);
});

test("keeps mixed immediate actions synchronized before their canonical wait", () => {
  const sequence = compileInputProgram(
    createInputProgram("timed-mixed-immediate", [
      inputTick([programKeyDown("Shift"), programPointerDown("right")], 53),
      inputTick([programKeyUp("Shift"), programPointerUp("right")]),
    ]),
  );

  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: W3C_KEY.Shift },
        { type: "pause", duration: 53 },
        { type: "keyUp", value: W3C_KEY.Shift },
      ],
    },
    {
      type: "pointer",
      id: "glaze-mouse",
      parameters: { pointerType: "mouse" },
      actions: [
        { type: "pointerDown", button: 2 },
        { type: "pause", duration: 53 },
        { type: "pointerUp", button: 2 },
      ],
    },
  ]);
});

test("preserves an actionless canonical wait across the participating source", () => {
  const sequence = compileInputProgram(
    createInputProgram("canonical-wait", [
      inputTick([programKeyDown("Shift")]),
      waitTick(67),
      inputTick([programKeyUp("Shift")]),
    ]),
  );

  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: W3C_KEY.Shift },
        { type: "pause", duration: 67 },
        { type: "keyUp", value: W3C_KEY.Shift },
      ],
    },
  ]);
});

test("keeps a key and timed pointer move synchronized with zero inactive padding", () => {
  const sequence = compileInputProgram(
    createInputProgram("timed-key-pointer-move", [
      inputTick(
        [
          programKeyDown("Shift"),
          programPointerMove(programViewportPoint(10, 20)),
        ],
        79,
      ),
      inputTick([programKeyUp("Shift")]),
    ]),
  );

  assert.deepEqual(sequence.sources, [
    {
      type: "key",
      id: "glaze-keyboard",
      actions: [
        { type: "keyDown", value: W3C_KEY.Shift },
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
          x: 10,
          y: 20,
          duration: 79,
        },
        { type: "pause", duration: 0 },
      ],
    },
  ]);
});

test("keeps non-W3C physical keys canonical and rejects them only at the bridge", () => {
  const program = createInputProgram("protocol-neutral-key", [
    inputTick([programKeyDown("Hyper")]),
    inputTick([programKeyUp("Hyper")]),
  ]);

  assert.equal(program.ticks[0]?.actions[0]?.device, "key");
  assert.throws(() => compileInputProgram(program), /unsupported key.*Hyper/i);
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
      pointerMove(viewportPoint(8, 13)),
      wheelScroll(viewportPoint(21, 34), 5, -8, 90),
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
    tick(pointerMove(viewportPoint(1, 2))),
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
  assert.throws(() => compileInputSequence("   ", [tick(keyDown("A"))]), /id/i);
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
          wheelScroll(viewportPoint(1, 2), 0, 1),
          wheelScroll(viewportPoint(1, 2), 0, 2),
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

test("requires explicitly tagged viewport points in types and at runtime", () => {
  assert.deepEqual(viewportPoint(12, 34), {
    coordinateSpace: "viewport",
    x: 12,
    y: 34,
  });

  const relativePoint = { x: 0.5, y: 0.5 };
  if (false) {
    // @ts-expect-error RelativePoint lacks the required viewport discriminant.
    pointerMove(relativePoint);
    // @ts-expect-error RelativePoint lacks the required viewport discriminant.
    wheelScroll(relativePoint, 0, 1);
  }

  const invalidPoint = {
    coordinateSpace: "relative",
    x: 1,
    y: 1,
  } as unknown as ViewportPoint;
  assert.throws(
    () =>
      compileInputSequence("relative-pointer", [
        tick(pointerMove(invalidPoint)),
      ]),
    /viewport coordinate space/i,
  );
  assert.throws(
    () =>
      compileInputSequence("relative-wheel", [
        tick(wheelScroll(invalidPoint, 0, 1)),
      ]),
    /viewport coordinate space/i,
  );
});

test("accepts safe-integer boundaries for protocol numeric fields", () => {
  const sequence = compileInputSequence("numeric-boundaries", [
    tick(
      pointerMove(
        viewportPoint(0, Number.MAX_SAFE_INTEGER),
        Number.MAX_SAFE_INTEGER,
      ),
    ),
    tick(
      wheelScroll(
        viewportPoint(Number.MAX_SAFE_INTEGER, 0),
        Number.MIN_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER,
      ),
    ),
  ]);

  assert.deepEqual(sequence.sources[0]?.actions[0], {
    type: "pointerMove",
    origin: "viewport",
    x: 0,
    y: Number.MAX_SAFE_INTEGER,
    duration: Number.MAX_SAFE_INTEGER,
  });
  assert.deepEqual(sequence.sources[1]?.actions[1], {
    type: "scroll",
    origin: "viewport",
    x: Number.MAX_SAFE_INTEGER,
    y: 0,
    deltaX: Number.MIN_SAFE_INTEGER,
    deltaY: Number.MAX_SAFE_INTEGER,
    duration: Number.MAX_SAFE_INTEGER,
  });
});

test("rejects coordinates and durations that are not non-negative safe integers", () => {
  for (const [label, action] of [
    ["negative-x", pointerMove(viewportPoint(-1, 2))],
    ["negative-y", pointerMove(viewportPoint(1, -2))],
    ["fractional-x", pointerMove(viewportPoint(1.5, 2))],
    ["fractional-y", pointerMove(viewportPoint(1, 2.5))],
    ["infinite-x", pointerMove(viewportPoint(Number.POSITIVE_INFINITY, 2))],
    ["nan-y", pointerMove(viewportPoint(1, Number.NaN))],
    ["unsafe-x", pointerMove(viewportPoint(Number.MAX_SAFE_INTEGER + 1, 2))],
    ["negative-duration", pointerMove(viewportPoint(1, 2), -1)],
    ["fractional-duration", pointerMove(viewportPoint(1, 2), 1.5)],
    [
      "infinite-duration",
      pointerMove(viewportPoint(1, 2), Number.POSITIVE_INFINITY),
    ],
    [
      "unsafe-duration",
      pointerMove(viewportPoint(1, 2), Number.MAX_SAFE_INTEGER + 1),
    ],
    ["wheel-negative-x", wheelScroll(viewportPoint(-1, 2), 0, 1)],
    ["wheel-fractional-y", wheelScroll(viewportPoint(1, 2.5), 0, 1)],
    ["wheel-nan-x", wheelScroll(viewportPoint(Number.NaN, 2), 0, 1)],
    [
      "wheel-unsafe-x",
      wheelScroll(viewportPoint(Number.MAX_SAFE_INTEGER + 1, 2), 0, 1),
    ],
    ["wheel-fractional-duration", wheelScroll(viewportPoint(1, 2), 0, 1, 1.5)],
    [
      "wheel-unsafe-duration",
      wheelScroll(viewportPoint(1, 2), 0, 1, Number.MAX_SAFE_INTEGER + 1),
    ],
  ] as const) {
    assert.throws(
      () => compileInputSequence(label, [tick(action)]),
      /non-negative safe integer/i,
      label,
    );
  }
});

test("rejects wheel deltas that are not signed safe integers or are both zero", () => {
  assert.throws(
    () =>
      compileInputSequence("zero-wheel", [
        tick(wheelScroll(viewportPoint(1, 2), 0, 0)),
      ]),
    /wheel deltas.*zero/i,
  );
  for (const [label, deltaX, deltaY] of [
    ["fractional-x", 0.5, 1],
    ["fractional-y", 1, -0.5],
    ["nan-x", Number.NaN, 1],
    ["infinite-y", 1, Number.POSITIVE_INFINITY],
    ["unsafe-x", Number.MAX_SAFE_INTEGER + 1, 1],
    ["unsafe-y", 1, Number.MIN_SAFE_INTEGER - 1],
  ] as const) {
    assert.throws(
      () =>
        compileInputSequence(label, [
          tick(wheelScroll(viewportPoint(1, 2), deltaX, deltaY)),
        ]),
      /wheel deltas.*signed safe integers/i,
      label,
    );
  }
});
