import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`. Meta is the primary action modifier on both targets (see
// transforms.e2e.ts).
//
// The `auto-layout-and-constraints` fixture holds a horizontal auto-layout frame
// with three children plus a fixed frame carrying a stretch-constrained child.
// The layout solver's effect is observed through each child's position field;
// assertions use position ORDER and CHANGE (robust to local-vs-world reporting)
// rather than absolute coordinates.

describe("editor auto layout and constraints", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("lays the auto-layout children out in a left-to-right row", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("auto-layout-and-constraints");

    await (await editor.node("Auto layout item one")).click();
    const first = (await editor.position()).x;
    await (await editor.node("Auto layout item two")).click();
    const second = (await editor.position()).x;
    await (await editor.node("Auto layout item three")).click();
    const third = (await editor.position()).x;

    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(third);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reflows the remaining children toward the start when one is deleted", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("auto-layout-and-constraints");

    await (await editor.node("Auto layout item two")).click();
    const beforeX = (await editor.position()).x;

    // Delete the first item; the layout solver pulls the rest toward the start.
    await (await editor.node("Auto layout item one")).click();
    await app.keyboard.press("Delete");

    await (await editor.node("Auto layout item two")).click();
    const afterX = (await editor.position()).x;

    expect(afterX).toBeLessThan(beforeX);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("stretches a horizontally-constrained child when its frame widens", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("auto-layout-and-constraints");

    await (await editor.node("Constraint stretched child")).click();
    const beforeWidth = Number(await (await editor.property("W")).value());

    // Widen the parent frame from its right edge; the stretch constraint grows
    // the child's width to match.
    await (await editor.node("Constraint frame")).click();
    await (
      await editor.handle("Constraint frame — right resize handle")
    ).dragBy({ x: 60, y: 0 });

    await (await editor.node("Constraint stretched child")).click();
    const afterWidth = Number(await (await editor.property("W")).value());

    expect(afterWidth).toBeGreaterThan(beforeWidth);
  });
});
