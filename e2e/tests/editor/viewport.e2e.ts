import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.js";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `e2e:check-types`.
//
// A pan moves the VIEW, not the objects: a node's world position (the X/Y
// property fields) is invariant across a pan, while its on-screen AX bounds
// shift. Those two oracles together pin the pan behavior.

describe("editor viewport", () => {
  it("pans the view with the wheel without moving the selected object", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
    const screenBefore = await rectangle.bounds();

    await editor.canvas.wheel({ deltaX: 140, deltaY: 90 });

    // World position is unchanged: the object did not move, the camera did.
    await editor.waitForPosition({ x: 200, y: 200 });

    // On-screen bounds shifted because the viewport scrolled under the content.
    const screenAfter = await rectangle.bounds();
    const shifted =
      Math.abs(screenAfter.x - screenBefore.x) > 1 ||
      Math.abs(screenAfter.y - screenBefore.y) > 1;
    expect(shifted).toBe(true);
  });

  it("keeps world position stable across a round-trip pan", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    await (await editor.node("Movable rectangle")).click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await editor.canvas.wheel({ deltaX: 120, deltaY: 0 });
    await editor.canvas.wheel({ deltaX: -120, deltaY: 0 });

    await editor.waitForPosition({ x: 200, y: 200 });
  });

  // The physical modifier-wheel primitive is available; Task 7 owns the live
  // cross-target product behavior and oracle for zoom.
  it.skip("zooms the canvas (deferred live product behavior)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");
    await (await editor.node("Movable rectangle")).click();
  });
});
