import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createInputComposer } from "../../../../harness/core/input/composer.ts";
import {
  viewportPoint,
  type InputSequence,
} from "../../../../harness/core/input/sequence.ts";
import type {
  BoundsTarget,
  RelativePoint,
} from "../../../../harness/core/input/geometry.ts";

const W3C_SHIFT = "\uE008";

test("builds composed input from canonical program ticks and wait ticks", () => {
  const source = readFileSync(
    new URL("../../../../harness/core/input/composer.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /from "\.\/program\.ts"/);
  assert.match(source, /\bcreateInputProgram\b/);
  assert.match(source, /\bwaitTick\(intent\.durationMs\)/);
});

test("composer resolves each referenced target once and executes one compiled sequence", async () => {
  let boundsCalls = 0;
  const target: BoundsTarget = {
    async bounds() {
      boundsCalls += 1;
      return { x: 100, y: 200, width: 80, height: 40 };
    },
  };
  const sequences: unknown[] = [];
  const composer = createInputComposer(async (sequence) => {
    sequences.push(sequence);
  });

  await composer
    .movePointerTo(target, { x: 0.25, y: 0.75 })
    .keyDown("Shift")
    .pointerDown()
    .movePointerTo(target, { x: 1, y: 1 })
    .pause(37)
    .pointerUp()
    .keyUp("Shift")
    .perform();

  assert.equal(boundsCalls, 1);
  assert.equal(sequences.length, 1);
  assert.deepEqual(sequences, [
    {
      id: "composed-input",
      requiredCapabilities: ["pointer", "keyboard"],
      sources: [
        {
          type: "key",
          id: "glaze-keyboard",
          actions: [
            { type: "pause", duration: 0 },
            { type: "keyDown", value: W3C_SHIFT },
            { type: "pause", duration: 0 },
            { type: "pause", duration: 0 },
            { type: "pause", duration: 37 },
            { type: "pause", duration: 0 },
            { type: "keyUp", value: W3C_SHIFT },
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
              x: 120,
              y: 230,
              duration: 0,
            },
            { type: "pause", duration: 0 },
            { type: "pointerDown", button: 0 },
            {
              type: "pointerMove",
              origin: "viewport",
              x: 180,
              y: 240,
              duration: 0,
            },
            { type: "pause", duration: 37 },
            { type: "pointerUp", button: 0 },
            { type: "pause", duration: 0 },
          ],
        },
      ],
    },
  ]);
});

test("composer caches an immutable bounds snapshot across repeated target uses", async () => {
  const mutableBounds = { x: 10, y: 20, width: 100, height: 80 };
  let targetBoundsCalls = 0;
  let mutatorBoundsCalls = 0;
  const target: BoundsTarget = {
    async bounds() {
      targetBoundsCalls += 1;
      return mutableBounds;
    },
  };
  const mutator: BoundsTarget = {
    async bounds() {
      mutatorBoundsCalls += 1;
      mutableBounds.x = 1_000;
      mutableBounds.y = 2_000;
      mutableBounds.width = 10;
      mutableBounds.height = 10;
      return { x: 200, y: 300, width: 20, height: 40 };
    },
  };
  const executed: InputSequence[] = [];

  await createInputComposer(async (sequence) => {
    executed.push(sequence);
  })
    .movePointerTo(target)
    .movePointerTo(mutator)
    .movePointerTo(target)
    .perform();

  assert.equal(targetBoundsCalls, 1);
  assert.equal(mutatorBoundsCalls, 1);
  assert.equal(executed.length, 1);
  const pointer = executed[0]?.sources.find(
    (candidate) => candidate.type === "pointer",
  );
  assert.deepEqual(pointer?.actions, [
    {
      type: "pointerMove",
      origin: "viewport",
      x: 60,
      y: 60,
      duration: 0,
    },
    {
      type: "pointerMove",
      origin: "viewport",
      x: 210,
      y: 320,
      duration: 0,
    },
    {
      type: "pointerMove",
      origin: "viewport",
      x: 60,
      y: 60,
      duration: 0,
    },
  ]);
});

test("composer supports viewport moves, named buttons, physical keys, and wheel input", async () => {
  const sequences: InputSequence[] = [];
  await createInputComposer(async (sequence) => {
    sequences.push(sequence);
  })
    .movePointerToViewport(viewportPoint(17, 23))
    .pointerDown("middle")
    .pointerUp("middle")
    .keyDown("Alt")
    .wheel({ deltaX: 8, deltaY: -13 })
    .keyUp("Alt")
    .perform();

  assert.equal(sequences.length, 1);
  const sequence = sequences[0];
  assert.ok(sequence);
  assert.deepEqual(sequence.requiredCapabilities, [
    "pointer",
    "keyboard",
    "scrollWheel",
  ]);
  const wheel = sequence.sources.find((source) => source.type === "wheel");
  assert.ok(wheel);
  assert.deepEqual(wheel.actions[4], {
    type: "scroll",
    origin: "viewport",
    x: 17,
    y: 23,
    deltaX: 8,
    deltaY: -13,
    duration: 100,
  });
});

test("composer is single-use before driver input", async () => {
  let executions = 0;
  const composer = createInputComposer(async () => {
    executions += 1;
  }).movePointerToViewport(viewportPoint(1, 2));

  await composer.perform();
  await assert.rejects(composer.perform(), /already performed/i);
  assert.throws(() => composer.pointerDown(), /already performed/i);
  assert.throws(() => composer.pause(1), /already performed/i);
  assert.equal(executions, 1);
});

test("composer becomes single-use even when validation or execution fails", async () => {
  const invalid = createInputComposer(async () => {
    assert.fail("invalid input must fail before execution");
  }).pointerUp();
  await assert.rejects(invalid.perform(), /pointer button is not down/i);
  await assert.rejects(invalid.perform(), /already performed/i);

  const driverError = new Error("driver failed");
  const rejected = createInputComposer(async () => {
    throw driverError;
  }).movePointerToViewport(viewportPoint(3, 5));
  await assert.rejects(
    rejected.perform(),
    (error: unknown) => error === driverError,
  );
  await assert.rejects(rejected.perform(), /already performed/i);
});

test("composer validates exact pauses and viewport points before driver input", async () => {
  let executions = 0;
  for (const duration of [
    -1,
    0,
    0.5,
    Number.NaN,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const composer = createInputComposer(async () => {
      executions += 1;
    });
    assert.throws(() => composer.pause(duration), /positive safe integer/i);
  }
  const composer = createInputComposer(async () => {
    executions += 1;
  });
  assert.throws(
    () => composer.movePointerToViewport({ x: 1, y: 2 } as never),
    /viewport coordinate space/i,
  );
  assert.equal(executions, 0);
});

test("composer does not launder a forged viewport point into a relative point", async () => {
  let boundsCalls = 0;
  let executions = 0;
  const target: BoundsTarget = {
    async bounds() {
      boundsCalls += 1;
      return { x: 10, y: 20, width: 100, height: 80 };
    },
  };
  const composer = createInputComposer(async () => {
    executions += 1;
  });

  composer.movePointerTo(
    target,
    viewportPoint(1, 1) as unknown as RelativePoint,
  );

  await assert.rejects(
    composer.perform(),
    /relative pointer point.*coordinate space/i,
  );
  assert.equal(boundsCalls, 1);
  assert.equal(executions, 0);
});
