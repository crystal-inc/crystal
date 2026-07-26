import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`. Meta is the primary action modifier on both targets (see
// transforms.e2e.ts).
//
// The Task-20 catalog ships no empty fixture, so creation cases start from
// `single-rectangle` and add a NEW node beside "Movable rectangle" — the fixture
// builder itself performs no creation. A drag-with-a-creation-tool-active draws a
// new shape regardless of what lies under the pointer, and the new node becomes
// the sole selection; its product-generated name is asserted only by cardinality
// and by being distinct from the pre-existing node. Tool shortcut letters are
// documented defaults confirmed during the manual passes.

interface DragCreatedTool {
  readonly label: string;
  readonly shortcut: string;
}

const DRAG_CREATED_TOOLS: readonly DragCreatedTool[] = [
  { label: "rectangle", shortcut: "r" },
  { label: "ellipse", shortcut: "o" },
  { label: "frame", shortcut: "f" },
  { label: "line", shortcut: "l" },
  { label: "section", shortcut: "Shift+s" },
];

describe("editor create / delete / undo", () => {
  for (const tool of DRAG_CREATED_TOOLS) {
    // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
    it(`creates a ${tool.label} with a real toolbar shortcut and pointer drag`, async () => {
      const { app, editor, input } = createHarness();
      await app.openFixture("single-rectangle");

      await app.keyboard.press(tool.shortcut);
      await input.dragBoundsBy(await editor.canvas.bounds(), { x: 120, y: 90 });

      const selected = await editor.selectedNames();
      expect(selected).toHaveLength(1);
      expect(selected[0]).not.toBe("Movable rectangle");
    });
  }

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("creates a text node and commits it", async () => {
    const { app, editor, input } = createHarness();
    await app.openFixture("single-rectangle");

    await app.keyboard.press("t");
    await input.dragBoundsBy(await editor.canvas.bounds(), { x: 140, y: 40 });
    // Leave the just-entered text edit session; the node stays selected.
    await app.keyboard.press("Escape");

    const selected = await editor.selectedNames();
    expect(selected).toHaveLength(1);
    expect(selected[0]).not.toBe("Movable rectangle");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("duplicates the selected node", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    await (await editor.node("Movable rectangle")).click();
    expect(await editor.selectedNames()).toEqual(["Movable rectangle"]);

    // The duplicate becomes the sole selection.
    await app.keyboard.press("Meta+d");
    expect(await editor.selectedNames()).toHaveLength(1);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("deletes the selected node, then undoes and redoes the deletion", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");

    await (await editor.node("Movable rectangle")).click();
    expect(await editor.selectedNames()).toEqual(["Movable rectangle"]);

    await app.keyboard.press("Delete");
    expect(await editor.selectedNames()).toEqual([]);

    // Undo restores the node and (via the selection sidecar) its selection.
    await app.keyboard.press("Meta+z");
    expect(await editor.selectedNames()).toEqual(["Movable rectangle"]);

    // Redo deletes it again.
    await app.keyboard.press("Meta+Shift+z");
    expect(await editor.selectedNames()).toEqual([]);
  });

  // Renames a node. Pending: rename is a Layers-panel-only interaction, and the
  // harness exposes no Layers-panel-scoped accessible locator.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("renames a node (no Layers-panel locator)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("single-rectangle");
    await (await editor.node("Movable rectangle")).click();
  });

  // Creates an arrow. Pending: the arrow tool has no confirmed single-key
  // creation shortcut in the harness contract (it lives under the line tool's
  // menu); a toolbar-menu locator is the documented follow-up.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("creates an arrow (no confirmed arrow shortcut)", async () => {
    const { app } = createHarness();
    await app.openFixture("single-rectangle");
  });

  // Creates a slice. Pending: slice is a frame-tool SUB-tool selected from a
  // menu, so it needs a toolbar-menu locator the harness does not yet expose.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("creates a slice (frame sub-tool needs a menu locator)", async () => {
    const { app } = createHarness();
    await app.openFixture("single-rectangle");
  });

  // Creates an image node. Pending: image creation opens the OS file picker,
  // which cannot be driven headlessly through the public harness.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("creates an image node (OS file picker)", async () => {
    const { app } = createHarness();
    await app.openFixture("single-rectangle");
  });
});
