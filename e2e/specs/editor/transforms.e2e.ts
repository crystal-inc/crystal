import { browser, expect } from "@wdio/globals";

import { findUniqueByAccessibleName } from "../../harness/core/accessibility/element.ts";
import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`.
//
// Both current targets run on macOS hardware, and the web app maps Cmd → primary
// action modifier there, so Meta is correct for web and native alike (documented
// default; revisit only if a non-macOS web host is added). The rotation and flip
// property controls are icon-only (no text accessible name), so those cases use a
// focused visual oracle rather than a readable property value.

describe("editor transforms", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("moves a node with a real pointer drag and reports the new position", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await rectangle.dragBy({ x: 90, y: 60 });
    await editor.waitForPosition({ x: 290, y: 260 });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("cancels an in-flight drag with Escape", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await rectangle.dragAndCancel({ by: { x: 90, y: 60 } });

    // Escape clears selection, so the public X/Y controls disappear. Re-click
    // the named node at its current AX bounds: if the drag wrongly committed,
    // this still selects the moved node and the exact position check fails.
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("moves a node through a multi-segment drag path", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await rectangle.dragThrough([
      { x: 0.5, y: 0.5 },
      { x: 0.8, y: 0.6 },
      { x: 0.9, y: 0.8 },
    ]);
    await editor.waitForPosition({ x: 240, y: 230 });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("locks a node drag to the dominant axis while Shift is held", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await rectangle.dragBy({ x: 90, y: 60 }, { whileHolding: ["Shift"] });
    await editor.waitForPosition({ x: 290, y: 200 });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("edits the X and Y position fields by keyboard", async () => {
    const { app, editor, input, target, automationProfile } = createHarness();
    await app.openFixture("single-rectangle");

    await (await editor.node("Movable rectangle")).click();
    await editor.waitForPosition({ x: 200, y: 200 });

    // Focus the X field, replace its value, and commit with Enter.
    await input.clickControl(
      await findUniqueByAccessibleName(target, automationProfile, "X", browser),
    );
    await app.keyboard.press("Meta+a");
    await app.keyboard.type("400");
    await app.keyboard.press("Enter");

    await input.clickControl(
      await findUniqueByAccessibleName(target, automationProfile, "Y", browser),
    );
    await app.keyboard.press("Meta+a");
    await app.keyboard.type("120");
    await app.keyboard.press("Enter");

    await editor.waitForPosition({ x: 400, y: 120 });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resizes from the bottom-right corner handle (grows width and height)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    const width = await editor.property("W");
    const height = await editor.property("H");
    const beforeW = Number(await width.value());
    const beforeH = Number(await height.value());

    await (
      await editor.handle("Primary handle rect — bottom right resize handle")
    ).dragBy({ x: 40, y: 40 });

    expect(Number(await width.value())).toBeGreaterThan(beforeW);
    expect(Number(await height.value())).toBeGreaterThan(beforeH);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resizes from the top-left corner handle (grows both axes outward)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    const width = await editor.property("W");
    const height = await editor.property("H");
    const beforeW = Number(await width.value());
    const beforeH = Number(await height.value());

    await (
      await editor.handle("Primary handle rect — top left resize handle")
    ).dragBy({ x: -40, y: -40 });

    expect(Number(await width.value())).toBeGreaterThan(beforeW);
    expect(Number(await height.value())).toBeGreaterThan(beforeH);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resizes from the right edge handle (width only)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    const width = await editor.property("W");
    const height = await editor.property("H");
    const beforeW = Number(await width.value());
    const beforeH = Number(await height.value());

    await (
      await editor.handle("Primary handle rect — right resize handle")
    ).dragBy({ x: 48, y: 0 });

    expect(Number(await width.value())).toBeGreaterThan(beforeW);
    expect(
      Math.abs(Number(await height.value()) - beforeH),
    ).toBeLessThanOrEqual(1);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resizes from the bottom edge handle (height only)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    const width = await editor.property("W");
    const height = await editor.property("H");
    const beforeW = Number(await width.value());
    const beforeH = Number(await height.value());

    await (
      await editor.handle("Primary handle rect — bottom resize handle")
    ).dragBy({ x: 0, y: 48 });

    expect(Number(await height.value())).toBeGreaterThan(beforeH);
    expect(Math.abs(Number(await width.value()) - beforeW)).toBeLessThanOrEqual(
      1,
    );
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("resizes from the center while Alt-dragging an edge handle", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    await editor.waitForPosition({ x: 220, y: 180 });
    const width = await editor.property("W");
    expect(Number(await width.value())).toBe(220);

    await (
      await editor.handle("Primary handle rect — right resize handle")
    ).dragBy({ x: 40, y: 0 }, { whileHolding: ["Alt"] });

    // Both horizontal edges move by 40 px, preserving the original center.
    await editor.waitForPosition({ x: 180, y: 180 });
    expect(Number(await width.value())).toBe(300);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("rotates a node from its rotation handle", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    // The rotation input is icon-only (no readable accessible value), so the
    // rotated result is asserted visually.
    await (
      await editor.handle("Primary handle rect — top right rotation")
    ).dragBy({ x: 30, y: 40 });
    await editor.canvas.matchVisual("primary-rect-rotated");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("flips an asymmetric node horizontally", async () => {
    const { app, editor, input, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("all-node-types");

    // The path is a triangle, so a horizontal flip is visually observable
    // (a plain rect would look identical after flipping).
    await (await editor.node("All types path")).click();
    await input.clickControl(
      await findUniqueByAccessibleName(
        target,
        automationProfile,
        "Flip horizontal",
        browser,
      ),
    );
    await editor.canvas.matchVisual("path-flipped-horizontal");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects a deep child under a rotated clipping parent and exposes its handles", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("nested-rotated-clipped");

    await (
      await editor.node("Deep child square")
    ).click({ at: { x: 0.5, y: 0.5 }, whileHolding: ["Alt"] });
    expect(await editor.selectedNames()).toEqual(["Deep child square"]);

    // The contextual handle projects through a non-commuting grandparent →
    // parent → child rotation chain; resolving it proves the projection holds.
    const handle = await editor.handle(
      "Deep child square — bottom right resize handle",
    );
    const bounds = await handle.bounds();
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);
    await editor.canvas.matchVisual("nested-deep-child-selected");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("undoes and redoes a move", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    const rectangle = await editor.node("Movable rectangle");
    await rectangle.click();
    await editor.waitForPosition({ x: 200, y: 200 });

    await rectangle.dragBy({ x: 100, y: 0 });
    await editor.waitForPosition({ x: 300, y: 200 });

    await app.keyboard.press("Meta+z");
    await editor.waitForPosition({ x: 200, y: 200 });

    await app.keyboard.press("Meta+Shift+z");
    await editor.waitForPosition({ x: 300, y: 200 });
  });

  // Dragging near an aligned edge snaps to it. Pending: the snapped position
  // depends on renderer snap thresholds with no dedicated accessible oracle;
  // exact-value assertions would be brittle and are covered in the human passes.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("snaps a dragged node to an aligned edge (no snap oracle)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");
    await (await editor.node("Secondary handle ellipse")).click();
  });

  // Clipping hides child content beyond a clipping frame. Pending: clipping is a
  // pure visual property with no accessible oracle — covered by the
  // renderer-canonical visual suite (Task 22), not this behavior suite.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("clips child content to its clipping frame (visual-only, covered by Task 22)", async () => {
    const { app } = createHarness();
    await app.openFixture("nested-rotated-clipped");
  });
});
