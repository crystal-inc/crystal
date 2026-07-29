import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

describe("canvas accessibility input", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects and moves a canvas object", async () => {
    const { app, editor, target } = createHarness();
    await applyVisualProfile(target);
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    expect(await editor.selectedNames()).toEqual(["Movable rectangle"]);
    await editor.waitForPosition({ x: 200, y: 200 });

    const before = await rectangle.bounds();
    await rectangle.dragBy({ x: 120, y: 80 });

    await editor.waitForPosition({ x: 320, y: 280 });
    const after = await rectangle.bounds();
    expect(after.x - before.x).toBeCloseTo(120, 0);
    expect(after.y - before.y).toBeCloseTo(80, 0);
    await editor.canvas.matchVisual("rectangle-moved");
  });

  it("opens the next test with a canonical scene baseline", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    await expect(editor.selectedNames()).resolves.toEqual([]);
    await (await editor.node("Movable rectangle")).click();
    await expect(editor.selectedNames()).resolves.toEqual([
      "Movable rectangle",
    ]);
    await editor.waitForPosition({ x: 200, y: 200 });
  });
});
