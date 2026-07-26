import { expect } from "@wdio/globals";

import { createApp } from "../../harness/core/lifecycle/app.ts";
import {
  isCheckboxChecked,
  waitForUniqueByAccessibleName,
} from "../../harness/core/accessibility/element.ts";
import { createInput } from "../../harness/core/input/input.ts";
import { createSession } from "../../harness/core/lifecycle/session.ts";
import { currentTarget } from "../../harness/core/runtime/target.ts";
import { currentAutomationProfile } from "../../harness/core/runtime/automationProfile.ts";

// App-level preference persistence. Behavioral runs are HUMAN-GATED; this file
// only has to typecheck under `pnpm --dir e2e check-types`. It uses the CORE harness only.
//
// `app.openFixture(...)` enables canvas accessibility as part of reaching the
// editor, which materializes the "Canvas" AX root (role=main). That root's
// presence is the positive oracle for "accessibility is on"; its absence is the
// oracle for "off". `session.reload()` re-hydrates the same workspace from
// IndexedDB, so a persisted preference survives it.

const CANVAS_NAME = "Canvas";
const PREFERENCES_HEADER_NAME = "Preferences";
const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";

describe("editor preferences persistence", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("keeps canvas accessibility enabled across a reload", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    const session = createSession(target, automationProfile, input);

    // openFixture leaves canvas accessibility enabled — the Canvas AX root is
    // present as the baseline.
    await app.openFixture("single-rectangle");
    await waitForUniqueByAccessibleName(target, automationProfile, CANVAS_NAME);

    await session.reload();

    // The persisted preference re-hydrates: the Canvas AX root is present again
    // WITHOUT re-running fixture setup.
    await waitForUniqueByAccessibleName(target, automationProfile, CANVAS_NAME);

    // Stronger oracle: expand the Preferences section and read the checkbox.
    const header = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      PREFERENCES_HEADER_NAME,
    );
    await input.clickControl(header);
    const toggle = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      ACCESSIBILITY_PREFERENCE_NAME,
    );
    await expect(
      await isCheckboxChecked(target, automationProfile, toggle),
    ).toBe(true);
  });

  // Theme (light/dark) persistence across a reload. Pending: the theme
  // SegmentedControl segments expose their accessible name only through a
  // `title` tooltip and carry NO accessible pressed/checked state, so there is
  // no accessible oracle for the ACTIVE theme to assert after a reload. The
  // desired "active theme is exposed as accessible state" contract lives in
  // `e2e/specs/future/theme-preference-oracle.e2e.ts`.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("persists the theme across a reload (no accessible active-theme oracle)", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    await app.openFixture("single-rectangle");
  });

  // Accessibility preference persistence across a full app RESTART. Pending: the
  // only harness path back into the editor after a restart is the fixture
  // launcher, which deterministically rebuilds its workspace AND re-enables
  // accessibility — so a restart cannot distinguish a persisted preference from
  // a freshly re-enabled one. Reload (above) is the sole observable persistence
  // path the harness models today.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("persists accessibility across a restart (launcher re-enables on reopen)", async () => {
    const target = currentTarget();
    const automationProfile = currentAutomationProfile();
    const input = createInput(target, automationProfile);
    const app = createApp(target, automationProfile, input);
    await app.openFixture("single-rectangle");
  });
});
