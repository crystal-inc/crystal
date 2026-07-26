import { browser, expect } from "@wdio/globals";

import { createApp } from "../../harness/core/lifecycle/app.ts";
import {
  elementBounds,
  findAllByAccessibleName,
  findUniqueByAccessibleName,
} from "../../harness/core/accessibility/element.ts";
import { createInput, type Rect } from "../../harness/core/input/input.ts";
import {
  currentTarget,
  type E2ETarget,
} from "../../harness/core/runtime/target.ts";
import {
  currentAutomationProfile,
  type AutomationProfile,
} from "../../harness/core/runtime/automationProfile.ts";
import { waitUntil } from "../../harness/core/wait.ts";

// App-level keyboard + clipboard coverage. Behavioral runs are HUMAN-GATED; this
// file only has to typecheck under `pnpm --dir e2e check-types`. It uses the CORE harness
// only — the canvas node count (elements with a given accessible name INSIDE the
// "Canvas" root) is the black-box oracle, so no editor harness is imported.
//
// Duplicate layer names are legal in product documents, so a copy/paste of a
// named node makes the count of that accessible name RISE — a positive oracle
// for the clipboard round-trip. A delete removes the name from the mirror; undo
// restores it.

const CANVAS_NAME = "Canvas";
const NODE_NAME = "Movable rectangle";

async function canvasNodeBounds(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
): Promise<Rect> {
  const root = await findUniqueByAccessibleName(
    target,
    automationProfile,
    CANVAS_NAME,
    browser,
  );
  const node = await findUniqueByAccessibleName(
    target,
    automationProfile,
    name,
    root,
  );
  return elementBounds(node);
}

async function waitForCanvasNodeCount(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  expected: (count: number) => boolean,
  description: string,
): Promise<void> {
  await waitUntil(
    async () => {
      const root = await findUniqueByAccessibleName(
        target,
        automationProfile,
        CANVAS_NAME,
        browser,
      );
      return expected(
        (await findAllByAccessibleName(target, automationProfile, name, root))
          .length,
      );
    },
    { description },
  );
}

describe("keyboard and clipboard shortcuts", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("deletes the selected node and restores it with undo", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    await app.openFixture("single-rectangle");

    await input.clickBounds(
      await canvasNodeBounds(target, automationProfile, NODE_NAME),
    );

    // Backspace removes the node — its accessible name leaves the mirror.
    await app.keyboard.press("Backspace");
    await waitForCanvasNodeCount(
      target,
      automationProfile,
      NODE_NAME,
      (count) => count === 0,
      "deleted node absent from the canvas mirror",
    );

    // Undo brings the same node back.
    await app.keyboard.press("Meta+z");
    await waitForCanvasNodeCount(
      target,
      automationProfile,
      NODE_NAME,
      (count) => count === 1,
      "undone node restored in the canvas mirror",
    );
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("copies and pastes a node with the clipboard shortcuts", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    await app.openFixture("single-rectangle");

    await input.clickBounds(
      await canvasNodeBounds(target, automationProfile, NODE_NAME),
    );
    await waitForCanvasNodeCount(
      target,
      automationProfile,
      NODE_NAME,
      (count) => count === 1,
      "single seeded node before paste",
    );

    // Copy then paste. Duplicate layer names are legal, so the pasted copy
    // raises the count of the accessible name. NOTE: this assumes the product
    // keeps the source name on paste; if paste appends a suffix, retarget this
    // assertion at the pasted name.
    await app.keyboard.press("Meta+c");
    await app.keyboard.press("Meta+v");
    await waitForCanvasNodeCount(
      target,
      automationProfile,
      NODE_NAME,
      (count) => count > 1,
      "pasted copy raises the canvas node count",
    );

    // Undo removes the pasted copy, returning to the single seeded node.
    await app.keyboard.press("Meta+z");
    await waitForCanvasNodeCount(
      target,
      automationProfile,
      NODE_NAME,
      (count) => count === 1,
      "undo removes the pasted copy",
    );
  });

  // A select-all shortcut selecting every node. Pending: selection's only
  // accessible oracle is the editor harness's `selectedNames()` (the mirror's
  // `Selected` description token), which app specs do not import. The canvas
  // node-count oracle used here cannot observe selection state, so select-all is
  // covered by the editor suite (`e2e/specs/editor/selection.e2e.ts`) instead.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("selects every node with select-all (no core selection oracle)", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    await app.openFixture("single-rectangle");
    await expect(
      await canvasNodeBounds(target, automationProfile, NODE_NAME),
    ).toBeTruthy();
  });
});
