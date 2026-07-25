import { browser, expect } from "@wdio/globals";

import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from "../../harness/core/accessibility/element.ts";
import { createInput } from "../../harness/core/input/input.ts";
import { createSession } from "../../harness/core/lifecycle/session.ts";
import { currentTarget } from "../../harness/core/runtime/target.ts";
import { currentAutomationProfile } from "../../harness/core/runtime/automationProfile.ts";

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

describe("future: rename a workspace from the picker", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("renames a workspace and reflects the new name as its accessible name", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const session = createSession(target, automationProfile, input);

    // Current behavior: create a workspace and return to the picker.
    await session.launch();
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        NEW_WORKSPACE_NAME,
      ),
    );
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      EDITOR_PREFERENCES_NAME,
    );
    await session.launch();

    // DESIRED CONTRACT (red today): a "Rename workspace" control exists;
    // activating it accepts a new name that becomes the card's accessible name.
    const rename = await findAllByAccessibleName(
      target,
      automationProfile,
      RENAME_WORKSPACE_NAME,
      browser,
    );
    expect(rename).toHaveLength(1);

    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        RENAME_WORKSPACE_NAME,
      ),
    );
    await input.keyboard.type(RENAMED_WORKSPACE_NAME);
    await input.keyboard.press("Enter");

    const renamed = await findAllByAccessibleName(
      target,
      automationProfile,
      RENAMED_WORKSPACE_NAME,
      browser,
    );
    expect(renamed).toHaveLength(1);
  });
});
