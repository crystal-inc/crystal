import { expect } from "@wdio/globals";

import type { Rect } from "../../harness/core/input.js";
import { observedValue, waitUntilValue } from "../../harness/core/wait.js";
import { createHarness } from "../../harness/index.js";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `e2e:check-types`.
//
// A pan moves the VIEW, not the objects: a node's world position (the X/Y
// property fields) is invariant across a pan, while its on-screen AX bounds
// shift. Those two oracles together pin the pan behavior.

interface BoundsReader {
  bounds(): Promise<Rect>;
}

const BOUNDS_TOLERANCE_PX = 1;

function shiftedFrom(current: Rect, reference: Rect): boolean {
  return (
    Math.abs(current.x - reference.x) > BOUNDS_TOLERANCE_PX ||
    Math.abs(current.y - reference.y) > BOUNDS_TOLERANCE_PX
  );
}

function nearBounds(current: Rect, expected: Rect): boolean {
  return (
    Math.abs(current.x - expected.x) <= BOUNDS_TOLERANCE_PX &&
    Math.abs(current.y - expected.y) <= BOUNDS_TOLERANCE_PX &&
    Math.abs(current.width - expected.width) <= BOUNDS_TOLERANCE_PX &&
    Math.abs(current.height - expected.height) <= BOUNDS_TOLERANCE_PX
  );
}

async function waitForBounds(
  node: BoundsReader,
  matches: (bounds: Rect) => boolean,
  expectation: string,
): Promise<Rect> {
  return waitUntilValue(
    async () => observedValue(await node.bounds()),
    matches,
    { description: `node AX bounds ${expectation}` },
  );
}

describe("editor viewport", () => {
  it("pans the view with the wheel without moving the selected object", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.wheel({ deltaX: 140, deltaY: 90 });

    await waitForBounds(
      rectangle,
      (current) => shiftedFrom(current, screenBefore),
      `to shift by more than ${BOUNDS_TOLERANCE_PX}px from ${JSON.stringify(screenBefore)}`,
    );

    // World position is unchanged: the object did not move, the camera did.
    await editor.waitForPosition({ x: 200, y: 200 });
  });

  it("keeps world position stable across a round-trip pan", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.wheel({ deltaX: 120, deltaY: 0 });
    await waitForBounds(
      rectangle,
      (current) => shiftedFrom(current, screenBefore),
      `to shift by more than ${BOUNDS_TOLERANCE_PX}px from ${JSON.stringify(screenBefore)}`,
    );

    await editor.canvas.wheel({ deltaX: -120, deltaY: 0 });
    await waitForBounds(
      rectangle,
      (current) => nearBounds(current, screenBefore),
      `to return within ${BOUNDS_TOLERANCE_PX}px of ${JSON.stringify(screenBefore)}`,
    );

    await editor.waitForPosition({ x: 200, y: 200 });
  });

  it("pans the view with a middle-button drag", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.dragBy({ x: 120, y: 70 }, { button: "middle" });
    await waitForBounds(
      rectangle,
      (current) => shiftedFrom(current, screenBefore),
      `to shift by more than ${BOUNDS_TOLERANCE_PX}px from ${JSON.stringify(screenBefore)}`,
    );

    await editor.waitForPosition({ x: 200, y: 200 });
  });

  it("pans the view with a Space-held drag", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.dragBy({ x: -100, y: 80 }, { whileHolding: ["Space"] });
    await waitForBounds(
      rectangle,
      (current) => shiftedFrom(current, screenBefore),
      `to shift by more than ${BOUNDS_TOLERANCE_PX}px from ${JSON.stringify(screenBefore)}`,
    );

    await editor.waitForPosition({ x: 200, y: 200 });
  });

  it("zooms the canvas with Meta+wheel without changing world position", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.wheel({
      deltaY: -120,
      whileHolding: ["Meta"],
    });

    const screenAfter = await waitForBounds(
      rectangle,
      (current) =>
        current.width > screenBefore.width + BOUNDS_TOLERANCE_PX &&
        current.height > screenBefore.height + BOUNDS_TOLERANCE_PX,
      `to grow by more than ${BOUNDS_TOLERANCE_PX}px in both dimensions from ${JSON.stringify(screenBefore)}`,
    );

    // Zoom changes only the view: world X/Y stay fixed while the selected
    // node's public AX box grows on screen.
    expect(screenAfter.width).toBeGreaterThan(screenBefore.width);
    expect(screenAfter.height).toBeGreaterThan(screenBefore.height);
    await editor.waitForPosition({ x: 200, y: 200 });
  });
});
