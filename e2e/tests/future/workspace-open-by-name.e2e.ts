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
// contracts that DO NOT EXIST YET. Unlike the smoke/editor/renderer suites
// (which must stay GREEN so they stay diagnostic about real regressions), these
// specs are expected to FAIL when run today — that is their purpose: they pin
// the intended contract so the gap is visible and tracked. They are NOT
// `it.skip`, and NOT empty placeholders. Do not "fix" a red here by weakening
// the assertion; fix it by building the product contract.
//
// CONTRACT: every workspace in the picker is exposed as an accessible control
// named by its workspace name, so a test (and a screen-reader user) can open a
// specific workspace by name. Today the picker renders each workspace as a plain
// clickable <div> with no role or accessible name → RED.
// ─────────────────────────────────────────────────────────────────────────────

const NEW_WORKSPACE_NAME = "New workspace";
const EDITOR_PREFERENCES_NAME = "Preferences";
const CREATED_WORKSPACE_NAME = "Untitled";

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

describe("future: open a workspace by its accessible name", () => {
  it("exposes each workspace as an accessible control and opens it by name", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const session = createSession(target, input);

    // Current behavior: create a workspace, which lands in its editor.
    await session.launch();
    await input.clickControl(await waitForUnique(target, NEW_WORKSPACE_NAME));
    await waitForUnique(target, EDITOR_PREFERENCES_NAME);

    // Return to the picker where the new workspace is now listed.
    await session.launch();
    await waitForUnique(target, NEW_WORKSPACE_NAME);

    // DESIRED CONTRACT (red today): the created workspace is addressable by its
    // accessible name and opening it re-enters the editor.
    const cards = await findAllByAccessibleName(
      target,
      CREATED_WORKSPACE_NAME,
      browser,
    );
    expect(cards).toHaveLength(1);

    await input.clickControl(await waitForUnique(target, CREATED_WORKSPACE_NAME));
    await waitForUnique(target, EDITOR_PREFERENCES_NAME);
  });
});
