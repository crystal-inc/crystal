import { expect } from "@wdio/globals";

import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`. Meta is the primary action modifier on both targets (see
// transforms.e2e.ts).
//
// A text node's CONTENT is not exposed as an accessible value (the mirror
// carries the node name, not its characters), so edits are asserted with a
// focused visual oracle; edit-ENTRY is asserted through the selection signal.

describe("editor text editing", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("enters text-edit mode on a double click", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("text-editing");

    await (await editor.node("Editable headline")).doubleClick();
    expect(await editor.selectedNames()).toEqual(["Editable headline"]);
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("types into a text node and commits the edit", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("text-editing");

    await (await editor.node("Editable headline")).doubleClick();
    await app.keyboard.press("Meta+a");
    await app.keyboard.type("Rewritten headline");
    await app.keyboard.press("Escape");

    await editor.canvas.matchVisual("headline-retyped");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects across multiple lines with the keyboard", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("text-editing");

    await (await editor.node("Editable body copy")).doubleClick();
    // Extend a selection from the start of the body across two lines.
    await app.keyboard.press("Meta+a");
    await editor.canvas.matchVisual("body-multiline-selected");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("undoes a text edit", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("text-editing");

    await (await editor.node("Editable headline")).doubleClick();
    await app.keyboard.press("Meta+a");
    await app.keyboard.type("Temporary");
    await app.keyboard.press("Escape");

    await app.keyboard.press("Meta+z");
    await editor.canvas.matchVisual("headline-edit-undone");
  });

  // IME composition (dead keys, CJK candidates). Pending: the harness keyboard
  // sends discrete key up/down events, not composition events, so IME input is
  // human-gated.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("accepts IME composition (no composition events)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("text-editing");
    await (await editor.node("Editable headline")).doubleClick();
  });

  // Changes a text node's font size / family via the panel. Pending: the text
  // property controls have no stable public accessible name in the harness
  // contract (font-size is icon-labelled), so there is no readable oracle yet.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("changes font size from the property panel (no stable text-control name)", async () => {
    const { app, editor } = createHarness();
    await app.openFixture("text-editing");
    await (await editor.node("Editable headline")).click();
  });
});
