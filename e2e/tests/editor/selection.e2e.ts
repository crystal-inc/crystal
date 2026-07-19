import { expect } from "@wdio/globals";

import { createInput } from "../../harness/core/input.js";
import { createHarness } from "../../harness/index.js";

// Behavioral runs are HUMAN-GATED (live web-BiDi / macOS-Mac2). This file only
// has to typecheck under `e2e:check-types`; the assertions below describe the
// intended black-box behavior verified during the manual web/macOS passes.
//
// Selection's only accessible oracle is `editor.selectedNames()` (the canvas
// mirror's `Selected` accessible-description token) plus each node's AX bounds —
// there is no Layers-panel-scoped or `aria-selected` signal.

describe("editor selection", () => {
  it("selects a single node by accessible name", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("overlapping-shapes");

    expect(await editor.selectedNames()).toEqual([]);
    await (await editor.node("Bottom overlap rect")).click();
    expect(await editor.selectedNames()).toEqual(["Bottom overlap rect"]);
  });

  it("deselects everything on a background click", async () => {
    const { app, editor, target } = createHarness();
    const input = createInput(target);
    await app.openFixture("overlapping-shapes");

    await (await editor.node("Bottom overlap rect")).click();
    expect(await editor.selectedNames()).toEqual(["Bottom overlap rect"]);

    // A click on empty canvas near the top-left corner (the fixture content is
    // centered, so this corner is background) clears the selection.
    await input.clickBounds(await editor.canvas.bounds(), {
      at: { x: 0.02, y: 0.02 },
    });
    expect(await editor.selectedNames()).toEqual([]);
  });

  it("selects the topmost node in a z-order overlap", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("overlapping-shapes");

    // The top rect paints over the bottom one; a click in the shared overlap
    // region (the top rect's top-left quadrant) resolves to the topmost node.
    await (await editor.node("Top overlap rect")).click({ x: 0.05, y: 0.05 });
    expect(await editor.selectedNames()).toEqual(["Top overlap rect"]);
  });

  it("selects every node with select-all", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await app.keyboard.press("Meta+a");
    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);
  });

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

  // Shift-adds a node to the selection. Pending: the harness has no
  // modifier-held pointer gesture (keyboard press/release cannot be composed
  // with a pointer click), so a Shift+click is not expressible today.
  it.skip("adds to the selection with Shift+click (no modifier-held pointer gesture)", async () => {
    const { app, editor, target } = createHarness();
    const input = createInput(target);
    await app.openFixture("selection-and-handles");
    await (await editor.node("Primary handle rect")).click();
    // Would need: hold Shift, click "Secondary handle ellipse", release Shift.
    await input.clickBounds(await editor.canvas.bounds());
    expect(await editor.selectedNames()).toHaveLength(2);
  });

  // Marquee-selects nodes intersected by an empty-space drag. Pending:
  // `input.dragBoundsBy` starts every drag at the bounds CENTER (no relative
  // start point), so an empty-canvas marquee origin cannot be expressed. A
  // relative drag-origin primitive is the documented follow-up.
  it.skip("marquee-selects intersected nodes (no relative drag origin)", async () => {
    const { app, editor, target } = createHarness();
    const input = createInput(target);
    await app.openFixture("selection-and-handles");
    await input.dragBoundsBy(await editor.canvas.bounds(), { x: 300, y: 200 });
    expect(await editor.selectedNames()).toHaveLength(2);
  });

  // A locked node resists selection/drag. Pending: no catalog fixture ships a
  // locked node, and the harness exposes no lock-state accessible oracle, so
  // there is nothing to establish or observe.
  it.skip("does not select a locked node (no locked fixture / lock oracle)", async () => {
    const { app } = createHarness();
    await app.openFixture("all-node-types");
  });

  // A hidden node is absent from the accessibility mirror. Pending: no fixture
  // ships a hidden node, and asserting absence would mean asserting a
  // non-materialized accessible name (no positive oracle).
  it.skip("omits a hidden node from the mirror (no hidden fixture / positive oracle)", async () => {
    const { app } = createHarness();
    await app.openFixture("all-node-types");
  });

  // The Layers panel highlights the same node the canvas selects. Pending: the
  // harness exposes no Layers-panel-scoped accessible locator, and the panel
  // marks selection only visually — the canvas mirror is the sole accessible
  // selection signal (already asserted above).
  it.skip("mirrors selection into the Layers panel (no Layers-panel locator)", async () => {
    const { app } = createHarness();
    await app.openFixture("selection-and-handles");
  });
});
