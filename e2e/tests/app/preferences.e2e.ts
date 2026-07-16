import { browser, expect } from "@wdio/globals";

import { createApp } from "../../harness/core/app.js";
import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
  isCheckboxChecked,
} from "../../harness/core/element.js";
import { createInput } from "../../harness/core/input.js";
import { createSession } from "../../harness/core/session.js";
import { currentTarget, type E2ETarget } from "../../harness/core/target.js";
import { waitUntil } from "../../harness/core/wait.js";

// App-level preference persistence. Behavioral runs are HUMAN-GATED; this file
// only has to typecheck under `e2e:check-types`. It uses the CORE harness only.
//
// `app.openFixture(...)` enables canvas accessibility as part of reaching the
// editor, which materializes the "Canvas" AX root (role=main). That root's
// presence is the positive oracle for "accessibility is on"; its absence is the
// oracle for "off". `session.reload()` re-hydrates the same workspace from
// IndexedDB, so a persisted preference survives it.

const CANVAS_NAME = "Canvas";
const PREFERENCES_HEADER_NAME = "Preferences";
const ACCESSIBILITY_PREFERENCE_NAME = "Adapt canvas for screen readers";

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

describe("editor preferences persistence", () => {
  it("keeps canvas accessibility enabled across a reload", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const app = createApp(target, input);
    const session = createSession(target, input);

    // openFixture leaves canvas accessibility enabled — the Canvas AX root is
    // present as the baseline.
    await app.openFixture("single-rectangle");
    await waitForUnique(target, CANVAS_NAME);

    await session.reload();

    // The persisted preference re-hydrates: the Canvas AX root is present again
    // WITHOUT re-running fixture setup.
    await waitForUnique(target, CANVAS_NAME);

    // Stronger oracle: expand the Preferences section and read the checkbox.
    const header = await waitForUnique(target, PREFERENCES_HEADER_NAME);
    await input.clickControl(header);
    const toggle = await waitForUnique(target, ACCESSIBILITY_PREFERENCE_NAME);
    await expect(await isCheckboxChecked(target, toggle)).toBe(true);
  });

  // Theme (light/dark) persistence across a reload. Pending: the theme
  // SegmentedControl segments expose their accessible name only through a
  // `title` tooltip and carry NO accessible pressed/checked state, so there is
  // no accessible oracle for the ACTIVE theme to assert after a reload. The
  // desired "active theme is exposed as accessible state" contract lives in
  // `e2e/tests/future/theme-preference-oracle.e2e.ts`.
  it.skip("persists the theme across a reload (no accessible active-theme oracle)", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const app = createApp(target, input);
    await app.openFixture("single-rectangle");
  });

  // Accessibility preference persistence across a full app RESTART. Pending: the
  // only harness path back into the editor after a restart is the fixture
  // launcher, which deterministically rebuilds its workspace AND re-enables
  // accessibility — so a restart cannot distinguish a persisted preference from
  // a freshly re-enabled one. Reload (above) is the sole observable persistence
  // path the harness models today.
  it.skip("persists accessibility across a restart (launcher re-enables on reopen)", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const app = createApp(target, input);
    await app.openFixture("single-rectangle");
  });
});
