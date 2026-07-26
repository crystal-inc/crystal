import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`. Meta is the primary action modifier on both targets (see
// transforms.e2e.ts). The group/ungroup/reorder shortcuts are documented
// defaults confirmed during the manual passes.

describe("editor hierarchy", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("groups a multi-selection then ungroups it back to the originals", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await app.keyboard.press("Meta+a");
    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);

    // Group → the new container becomes the sole selection (its name is
    // product-generated, so only the cardinality is asserted).
    await app.keyboard.press("Meta+g");
    expect(await editor.selectedNames()).toHaveLength(1);

    // Ungroup → the two original members are selected again.
    await app.keyboard.press("Meta+Shift+g");
    expect(await editor.selectedNames()).toEqual([
      "Primary handle rect",
      "Secondary handle ellipse",
    ]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reorders z-order so a sent-to-back node stops winning the overlap hit", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("overlapping-shapes");

    // The top rect wins the overlap hit initially.
    await (
      await editor.node("Top overlap rect")
    ).click({
      at: { x: 0.05, y: 0.05 },
    });
    expect(await editor.selectedNames()).toEqual(["Top overlap rect"]);

    // Send it to the back; the bottom rect now wins the same overlap point.
    await app.keyboard.press("Meta+Shift+[");
    await (
      await editor.node("Top overlap rect")
    ).click({
      at: { x: 0.05, y: 0.05 },
    });
    expect(await editor.selectedNames()).toEqual(["Bottom overlap rect"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects frame and section container nodes", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("all-node-types");

    await (await editor.node("All types frame")).click();
    expect(await editor.selectedNames()).toEqual(["All types frame"]);

    await (await editor.node("All types section")).click();
    expect(await editor.selectedNames()).toEqual(["All types section"]);
  });

  // Reparents a node under a frame by dragging it in. Pending: the parent-child
  // relationship has no accessible oracle, and reparent preserves world
  // position, so a successful reparent is indistinguishable from a plain move
  // through the public harness.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("reparents a node into a frame (no parent-link oracle)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("all-node-types");
    await (await editor.node("All types rectangle")).dragBy({ x: -240, y: 0 });
  });

  // A section absorbs siblings it overlaps on placement. Pending: absorption
  // changes only the parent link (no world-position or accessible change), so
  // there is no black-box oracle for it.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("absorbs an overlapping sibling into a section (no parent-link oracle)", async () => {
    const { app } = createHarness();
    await app.openFixture("all-node-types");
  });
});
