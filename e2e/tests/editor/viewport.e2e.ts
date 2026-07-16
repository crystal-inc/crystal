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

    await editor.canvas.pan({ x: 140, y: 90 });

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

    await editor.canvas.pan({ x: 120, y: 0 });
    await editor.canvas.pan({ x: -120, y: 0 });

    await editor.waitForPosition({ x: 200, y: 200 });
  });

  // Zooming the canvas. Pending: the harness `CanvasViewport` exposes pan only;
  // pinch-zoom requires the `multiTouch` capability, which the mouse-keyboard
  // targets do not provide, and there is no modifier-wheel (Ctrl/Cmd+wheel)
  // primitive. A zoom gesture is the documented follow-up.
  it.skip("zooms the canvas (no zoom gesture in the harness yet)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");
    await (await editor.node("Movable rectangle")).click();
  });
});
