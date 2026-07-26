import { browser, expect } from "@wdio/globals";

import {
  elementBounds,
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  isCheckboxChecked,
} from "../../harness/core/accessibility/element.ts";
import { waitUntil } from "../../harness/core/wait.ts";
import { createHarness } from "../../harness/index.ts";

const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";
const PREFERENCES_HEADER_NAME = "Preferences";
const CANVAS_NAME = "Canvas";

// Behavioral run is human-gated (needs the live web/macOS stack). This spec only
// has to typecheck under `pnpm --dir e2e check-types`; it is driven with `--spec` in a live
// session, never headlessly.
describe("cross-platform input primitives", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("toggles the accessibility control with mouse, keyboard, and wheel", async () => {
    const { app, input, target, automationProfile } = createHarness();

    await app.openFixture("single-rectangle");

    if (
      (
        await findAllByAccessibleName(
          target,
          automationProfile,
          ACCESSIBILITY_PREFERENCE_NAME,
          browser,
        )
      ).length === 0
    ) {
      await input.clickControl(
        await findUniqueByAccessibleName(
          target,
          automationProfile,
          PREFERENCES_HEADER_NAME,
          browser,
        ),
      );
    }

    const preference = () =>
      findUniqueByAccessibleName(
        target,
        automationProfile,
        ACCESSIBILITY_PREFERENCE_NAME,
        browser,
      );
    const isEnabled = async () =>
      isCheckboxChecked(target, automationProfile, await preference());

    // openFixture leaves canvas accessibility enabled — that is our baseline.
    await waitUntil(isEnabled, {
      description: "accessibility preference enabled after fixture open",
    });

    // Mouse: a real pointer click on the control toggles it off.
    await input.clickControl(await preference());
    await waitUntil(async () => !(await isEnabled()), {
      description: "accessibility preference disabled after mouse toggle",
    });

    // Keyboard: the pointer click leaves the checkbox focused, exactly as a
    // user's click does; Space toggles that focused control back on.
    await app.keyboard.press("Space");
    await waitUntil(isEnabled, {
      description: "accessibility preference re-enabled after Space",
    });

    // Wheel: scroll the canvas surface with a real wheel input.
    const canvasBounds = await elementBounds(
      await findUniqueByAccessibleName(
        target,
        automationProfile,
        CANVAS_NAME,
        browser,
      ),
    );
    await input.wheel(canvasBounds, { deltaY: 240 });

    // Visible state after every action: the control remains enabled.
    await expect(await isEnabled()).toBe(true);
  });
});
