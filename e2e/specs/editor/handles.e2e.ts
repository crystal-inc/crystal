import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`.
//
// Task-16 contextual controls (resize / rotation / connector-endpoint /
// path-vertex handles) are exposed as `role=button` mirror elements with
// deterministic accessible names, projected ONLY while their owner is selected
// (path vertices additionally require path-edit mode). Each case first selects
// the owner by name, then reaches the control by name and acts on its reported
// bounds.

describe("editor contextual handles", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reaches a resize handle by name and acts on its bounds", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    const handle = await editor.handle(
      "Primary handle rect — bottom right resize handle",
    );
    const bounds = await handle.bounds();
    expect(bounds.width).toBeGreaterThan(0);
    expect(bounds.height).toBeGreaterThan(0);

    const width = await editor.property("W");
    const before = Number(await width.value());
    await handle.dragBy({ x: 36, y: 36 });
    expect(Number(await width.value())).toBeGreaterThan(before);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reaches every rotation handle of a selected node by name", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("selection-and-handles");

    await (await editor.node("Primary handle rect")).click();
    for (const corner of [
      "top left",
      "top right",
      "bottom right",
      "bottom left",
    ]) {
      const handle = await editor.handle(
        `Primary handle rect — ${corner} rotation`,
      );
      const bounds = await handle.bounds();
      expect(bounds.width).toBeGreaterThan(0);
    }
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reaches a line's connector endpoints and drags one", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("all-node-types");

    await (await editor.node("All types line")).click();
    const start = await editor.handle("All types line — start point");
    const end = await editor.handle("All types line — end point");
    expect((await start.bounds()).width).toBeGreaterThan(0);
    expect((await end.bounds()).width).toBeGreaterThan(0);

    await end.dragBy({ x: 30, y: 30 });
    await editor.canvas.matchVisual("line-endpoint-dragged");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reaches an arrow's connector endpoints", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("all-node-types");

    await (await editor.node("All types arrow")).click();
    const start = await editor.handle("All types arrow — start point");
    const end = await editor.handle("All types arrow — end point");
    expect((await start.bounds()).width).toBeGreaterThan(0);
    expect((await end.bounds()).width).toBeGreaterThan(0);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reaches a path's vertices in path-edit mode and drags one", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("path-and-gradient-editing");

    // Double-click a path node enters path-edit mode, which projects its vertex
    // handles.
    await (await editor.node("Editable vector path")).doubleClick();
    const vertex = await editor.handle("Editable vector path — vertex 1");
    expect((await vertex.bounds()).width).toBeGreaterThan(0);

    await vertex.dragBy({ x: 20, y: -16 });
    await editor.canvas.matchVisual("path-vertex-dragged");
  });
});
