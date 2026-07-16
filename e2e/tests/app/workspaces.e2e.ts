import { browser, expect } from "@wdio/globals";

import {
  findAllByAccessibleName,
  findUniqueByAccessibleName,
} from "../../harness/core/element.js";
import { createInput } from "../../harness/core/input.js";
import { createSession } from "../../harness/core/session.js";
import { currentTarget, type E2ETarget } from "../../harness/core/target.js";
import { waitUntil } from "../../harness/core/wait.js";

// App-level (non-editor) coverage. Behavioral runs are HUMAN-GATED (live
// web-BiDi / macOS-Mac2); this file only has to typecheck under
// `e2e:check-types`. It uses the CORE harness only — no editor harness, no
// fixture builders — and drives the workspace picker entirely through visible
// accessible controls.
//
// Observed accessible controls on the picker: the "New workspace" button, the
// per-card "Delete workspace" button, "Import .fig", and (after an imperfect
// import) "Open workspace" / "Dismiss". A workspace CARD is a plain clickable
// div with no role or accessible name, so opening a specific existing workspace
// by name is not black-box expressible; and there is no rename control at all.
// Those journeys are honest `it.skip`s below and desired-behavior contracts live
// in `e2e/tests/future/`.

const NEW_WORKSPACE_NAME = "New workspace";
const DELETE_WORKSPACE_NAME = "Delete workspace";
const EDITOR_PREFERENCES_NAME = "Preferences";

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

async function waitForAbsent(
  target: Readonly<E2ETarget>,
  name: string,
): Promise<void> {
  await waitUntil(
    async () => (await findAllByAccessibleName(target, name, browser)).length === 0,
    { description: `no accessible name ${JSON.stringify(name)}` },
  );
}

describe("workspace management", () => {
  it("creates a workspace and enters its editor", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const session = createSession(target, input);

    // Start from a fresh picker (web navigates to "/", native relaunches).
    await session.launch();

    const create = await waitForUnique(target, NEW_WORKSPACE_NAME);
    await input.clickControl(create);

    // Entering the editor replaces the picker: the "New workspace" control is
    // gone and the empty-state Preferences section is present.
    await waitForAbsent(target, NEW_WORKSPACE_NAME);
    await waitForUnique(target, EDITOR_PREFERENCES_NAME);
  });

  it("keeps the picker responsive across a relaunch", async () => {
    const target = currentTarget();
    const input = createInput(target);
    const session = createSession(target, input);

    await session.launch();
    await waitForUnique(target, NEW_WORKSPACE_NAME);

    // A relaunch returns to a usable picker with the create affordance intact.
    await session.launch();
    const create = await waitForUnique(target, NEW_WORKSPACE_NAME);
    await expect(await create.isEnabled()).toBe(true);
  });

  // Opening a specific existing workspace by its visible name. Pending: the
  // picker renders each workspace as a plain clickable <div> with no accessible
  // role or accessible name — only the create/delete/import controls are
  // addressable — so there is no accessible-name locator for a named card. The
  // desired "workspaces are addressable by name" contract lives in
  // `e2e/tests/future/workspace-open-by-name.e2e.ts`.
  it.skip("opens a named workspace from the picker (cards expose no accessible name)", async () => {
    const target = currentTarget();
    await waitForUnique(target, NEW_WORKSPACE_NAME);
  });

  // Renaming a workspace from the picker. Pending: the picker exposes no rename
  // control (a card shows its name as static text; new workspaces are created as
  // "Untitled"). The desired rename contract lives in
  // `e2e/tests/future/workspace-rename.e2e.ts`.
  it.skip("renames a workspace (no rename control exposed)", async () => {
    const target = currentTarget();
    await waitForUnique(target, NEW_WORKSPACE_NAME);
  });

  // Deleting a workspace. Pending: the "Delete workspace" button is present but
  // (a) it is hover-revealed (opacity-gated) so it is not stably materialized
  // for the accessible-name query without a hover-intent primitive, and (b) it
  // triggers a native `window.confirm` dialog, which the accessible-name harness
  // cannot accept on web. A confirm-less delete flow is the desired contract.
  it.skip("deletes a workspace (hover-gated control + native confirm dialog)", async () => {
    const target = currentTarget();
    await waitForUnique(target, DELETE_WORKSPACE_NAME);
  });
});
