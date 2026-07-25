import { browser, expect } from "@wdio/globals";

import { createApp } from "../../harness/core/lifecycle/app.ts";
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
// contracts that DO NOT EXIST YET. These specs are expected to FAIL today and
// are kept separate from the green smoke/editor/renderer suites. They are NOT
// `it.skip` and NOT empty. Fix a red here by building the product contract.
//
// CONTRACT: the theme control exposes the ACTIVE theme as accessible state, so a
// test (and a screen-reader user) can observe and verify the current theme and
// its persistence. Today the theme SegmentedControl segments expose their name
// only via a `title` tooltip and carry no accessible pressed/checked state, so
// the active theme has no accessible oracle → RED.
// ─────────────────────────────────────────────────────────────────────────────

const PREFERENCES_HEADER_NAME = "Preferences";
const DARK_THEME_SEGMENT_NAME = "Dark";
const ACTIVE_DARK_THEME_ORACLE = "Theme: Dark";

describe("future: active theme is exposed as accessible state", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("selects Dark and exposes the active theme as an accessible oracle", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    const session = createSession(target, automationProfile, input);

    // Current behavior: reach the editor and reveal the Preferences section.
    await app.openFixture("single-rectangle");
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        PREFERENCES_HEADER_NAME,
      ),
    );

    // Select the Dark theme segment (its accessible name comes from its title).
    await input.clickControl(
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        DARK_THEME_SEGMENT_NAME,
      ),
    );

    // DESIRED CONTRACT (red today): the active theme is observable as accessible
    // state, and it persists across a reload.
    const active = await findAllByAccessibleName(
      target,
      automationProfile,
      ACTIVE_DARK_THEME_ORACLE,
      browser,
    );
    expect(active).toHaveLength(1);

    await session.reload();
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      ACTIVE_DARK_THEME_ORACLE,
    );
  });
});
