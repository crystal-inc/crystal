import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Behavioral runs are HUMAN-GATED (live web-BiDi / macOS-Mac2). This file only
// has to typecheck under `pnpm --dir e2e check-types`; the assertions below describe the
// intended black-box behavior to be verified during the Task 8 live web/macOS
// passes.
//
// Selection's only accessible oracle is `editor.selectedNames()` (the canvas
// mirror's standard selected state) plus each node's AX bounds — there is no
// Layers-panel-scoped selection signal.

describe("editor selection", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects a single node by accessible name", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("overlapping-shapes");

    expect(await editor.selectedNames()).toEqual([]);
    await (
      await editor.node("Bottom overlap rect")
    ).click({ at: { x: 0.25, y: 0.25 } });
    expect(await editor.selectedNames()).toEqual(["Bottom overlap rect"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("deselects everything on a background click", async () => {
    const { app, editor, input } = createHarness();
    await app.openFixture("overlapping-shapes");

    await (
      await editor.node("Bottom overlap rect")
    ).click({ at: { x: 0.25, y: 0.25 } });
    expect(await editor.selectedNames()).toEqual(["Bottom overlap rect"]);

    // The AX mirror spans the full window, including app chrome. This pinned
    // canvas-relative point is inside the physical editor surface and outside
    // both fixture rectangles on web and macOS.
    await input.clickBounds(await editor.canvas.bounds(), {
      at: { x: 0.4, y: 0.8 },
    });
    expect(await editor.selectedNames()).toEqual([]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects the topmost node in a z-order overlap", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("overlapping-shapes");

    // The top rect paints over the bottom one; a click in the shared overlap
    // region (the top rect's top-left quadrant) resolves to the topmost node.
    await (
      await editor.node("Top overlap rect")
    ).click({
      at: { x: 0.05, y: 0.05 },
    });
    expect(await editor.selectedNames()).toEqual(["Top overlap rect"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects every node with select-all", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await app.keyboard.press("Meta+a");
    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects a group, then enters it to select the child", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("all-node-types");

    // A single click over a grouped child bubbles the selection to the group.
    const child = await editor.node("All types group child");
    await child.click();
    expect(await editor.selectedNames()).toEqual(["All types group"]);

    // A double click enters the group and selects the child itself.
    await child.doubleClick();
    expect(await editor.selectedNames()).toEqual(["All types group child"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("adds to the selection with Shift+click", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    await (
      await editor.node("Secondary handle ellipse")
    ).click({ whileHolding: ["Shift"] });

    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("bypasses nested-container drill navigation with Alt+click", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("nested-rotated-clipped");

    // The deep child is the last-painted fixture object and its center is
    // inside both clipping ancestors. A plain raw hit drills only to the
    // nested "Rotated inner frame"; Alt bypasses that navigation target and
    // selects the physical raw hit itself.
    const child = await editor.node("Deep child square");
    const childCenter = { x: 0.5, y: 0.5 } as const;
    await child.click({ at: childCenter });
    expect(await editor.selectedNames()).toEqual(["Rotated inner frame"]);

    // The complete rotated fixture stays within screen x≈521..919 and
    // y≈96..464. This canvas-relative point is (480,576) on web and
    // (512,666) on macOS: empty on both pinned profiles. Clicking there clears
    // selection and moves the pointer away, so the later child click starts an
    // independent physical click sequence rather than completing a double-click.
    await editor.canvas.click({ at: { x: 0.4, y: 0.8 } });
    expect(await editor.selectedNames()).toEqual([]);

    await child.click({
      at: childCenter,
      whileHolding: ["Alt"],
    });
    expect(await editor.selectedNames()).toEqual(["Deep child square"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("marquee-selects both fixture nodes from empty canvas space", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    const canvas = await editor.canvas.bounds();
    const primary = await (await editor.node("Primary handle rect")).bounds();
    const secondary = await (
      await editor.node("Secondary handle ellipse")
    ).bounds();
    const margin = 32;

    // The fixture contains only these two non-overlapping objects. Starting
    // above and left of both AX bounds is verified empty fixture space; ending
    // below and right draws a physical canvas marquee across both objects.
    await editor.canvas.drag({
      from: {
        x:
          (Math.min(primary.x, secondary.x) - canvas.x - margin) / canvas.width,
        y:
          (Math.min(primary.y, secondary.y) - canvas.y - margin) /
          canvas.height,
      },
      to: {
        x:
          (Math.max(primary.x + primary.width, secondary.x + secondary.width) -
            canvas.x +
            margin) /
          canvas.width,
        y:
          (Math.max(
            primary.y + primary.height,
            secondary.y + secondary.height,
          ) -
            canvas.y +
            margin) /
          canvas.height,
      },
    });

    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("shows named-node hover without changing selection", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    expect(await editor.selectedNames()).toEqual(["Primary handle rect"]);

    await (await editor.node("Secondary handle ellipse")).movePointerTo();
    expect(await editor.selectedNames()).toEqual(["Primary handle rect"]);

    // Task 8 generates and reviews this renderer-keyed baseline from the live
    // web and macOS targets; Task 7 deliberately does not fabricate an image.
    await editor.canvas.matchVisual("secondary-handle-ellipse-hovered");
  });

  // A locked node resists selection/drag. Pending: no catalog fixture ships a
  // locked node, and the harness exposes no lock-state accessible oracle, so
  // there is nothing to establish or observe.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("does not select a locked node (no locked fixture / lock oracle)", async () => {
    const { app } = createHarness();
    await app.openFixture("all-node-types");
  });

  // A hidden node is absent from the accessibility mirror. Pending: no fixture
  // ships a hidden node, and asserting absence would mean asserting a
  // non-materialized accessible name (no positive oracle).
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("omits a hidden node from the mirror (no hidden fixture / positive oracle)", async () => {
    const { app } = createHarness();
    await app.openFixture("all-node-types");
  });

  // The Layers panel highlights the same node the canvas selects. Pending: the
  // harness exposes no Layers-panel-scoped accessible locator, and the panel
  // marks selection only visually — the canvas mirror is the sole accessible
  // selection signal (already asserted above).
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("mirrors selection into the Layers panel (no Layers-panel locator)", async () => {
    const { app } = createHarness();
    await app.openFixture("selection-and-handles");
  });
});
