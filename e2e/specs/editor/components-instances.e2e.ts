import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`.
//
// The `components-and-instances` fixture holds a component set with one variant
// plus a standalone instance of it. Selection resolves each by accessible name;
// the instance renders as a texture snapshot of its variant, asserted visually.

describe("editor components and instances", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects a variant inside a component set", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("components-and-instances");

    // A single click over a variant selects the variant itself.
    await (await editor.node("Button variant default")).click();
    expect(await editor.selectedNames()).toEqual(["Button variant default"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects an instance node", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("components-and-instances");

    await (await editor.node("Button instance")).click();
    expect(await editor.selectedNames()).toEqual(["Button instance"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("renders an instance as a snapshot of its variant", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("components-and-instances");

    // The instance and its source variant paint the same content.
    await (await editor.node("Button instance")).click();
    await editor.canvas.matchVisual("instance-mirrors-variant");
  });

  // Detaches an instance from its component. Pending: detach lives in the canvas
  // context menu, and the harness exposes no menu-item locator in its contract.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("detaches an instance (no context-menu locator)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("components-and-instances");
    await (await editor.node("Button instance")).click();
  });

  // Adds a variant to the component set. Pending: add-variant has no confirmed
  // single-key shortcut and is otherwise a menu action the harness cannot yet
  // reach.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("adds a variant to the set (no add-variant locator)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("components-and-instances");
    await (await editor.node("Button component set")).click();
  });

  // Creates a new instance by dragging from the set. Pending: instance creation
  // is a drag-from-panel / menu gesture the harness contract does not model.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("creates an instance from the set (no drag-from-panel gesture)", async () => {
    const { app } = createHarness();
    await app.openFixture("components-and-instances");
  });
});
