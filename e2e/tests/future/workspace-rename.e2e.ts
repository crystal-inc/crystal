import { browser, expect } from "@wdio/globals";

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
} from "../../harness/core/element.js";
import { createInput } from "../../harness/core/input.js";
import { createSession } from "../../harness/core/session.js";
import { currentTarget, type E2ETarget } from "../../harness/core/target.js";
import { waitUntil } from "../../harness/core/wait.js";

// ─────────────────────────────────────────────────────────────────────────────
// FUTURE suite — EXPECTED RED, diagnostically separate.
//
// The `future/` suite holds REAL desired-behavior assertions for product
// contracts that DO NOT EXIST YET. These specs are expected to FAIL today; that
// is intentional and kept separate from the green smoke/editor/renderer suites.
// They are NOT `it.skip` and NOT empty. Fix a red here by building the product
// contract, never by weakening the assertion.
//
// CONTRACT: the workspace picker exposes a "Rename workspace" control that
// renames a workspace in place, and the new name becomes the card's accessible
// name. Today the picker has no rename control and cards carry no accessible
// name → RED.
// ─────────────────────────────────────────────────────────────────────────────

const NEW_WORKSPACE_NAME = "New workspace";
const EDITOR_PREFERENCES_NAME = "Preferences";
const RENAME_WORKSPACE_NAME = "Rename workspace";
const RENAMED_WORKSPACE_NAME = "Renamed workspace";

async function waitForUnique(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<WebdriverIO.Element> {
  await waitUntil(
    async () => (await findAllByAccessibleName(target, name, browser)).length === 1,
    { description: `one accessible name ${JSON.stringify(name)}` },
  );
  return findUniqueByAccessibleName(target, name, browser);
}

describe("future: rename a workspace from the picker", () => {
  it("renames a workspace and reflects the new name as its accessible name", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const session = createSession(target, input);

    // Current behavior: create a workspace and return to the picker.
    await session.launch();
    await input.clickControl(await waitForUnique(target, NEW_WORKSPACE_NAME));
    await waitForUnique(target, EDITOR_PREFERENCES_NAME);
    await session.launch();

    // DESIRED CONTRACT (red today): a "Rename workspace" control exists;
    // activating it accepts a new name that becomes the card's accessible name.
    const rename = await findAllByAccessibleName(
      target,
      RENAME_WORKSPACE_NAME,
      browser,
    );
    expect(rename).toHaveLength(1);

    await input.clickControl(await waitForUnique(target, RENAME_WORKSPACE_NAME));
    await input.keyboard.type(RENAMED_WORKSPACE_NAME);
    await input.keyboard.press("Enter");

    const renamed = await findAllByAccessibleName(
      target,
      RENAMED_WORKSPACE_NAME,
      browser,
    );
    expect(renamed).toHaveLength(1);
  });
});
