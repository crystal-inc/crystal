import { expect } from "@wdio/globals";

import { createSession } from "../../harness/core/lifecycle/session.ts";
import { createHarness } from "../../harness/index.ts";

// Behavioral runs are HUMAN-GATED. This file only has to typecheck under
// `pnpm --dir e2e check-types`.
//
// The E2E fixture launcher deterministically REBUILDS its workspace on every
// open (it deletes the IndexedDB store, re-seeds, then rebuilds the scene), so a
// launcher re-open never carries prior edits by design. `session.reload()` (a
// refresh of the already-loaded editor URL) is therefore the only persistence
// path the harness exposes — it re-hydrates the same workspace from IndexedDB.
// After a reload, the persisted accessibility preference keeps the canvas mirror
// present, so nodes resolve without re-running fixture setup.

describe("editor persistence", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("preserves a moved node across a reload", async () => {
    const { app, editor, input, target, automationProfile } = createHarness();
    const session = createSession(target, automationProfile, input);
    await app.openFixture("persistence-and-export");

    const rectangle = await editor.node("Persisted rectangle");
    await rectangle.click();
    await rectangle.dragBy({ x: 60, y: 40 });
    const moved = await editor.position();

    await session.reload();

    // The same workspace re-hydrates from IndexedDB with the edit intact.
    const reloaded = await editor.node("Persisted rectangle");
    await reloaded.click();
    await editor.waitForPosition({ x: moved.x, y: moved.y });
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("preserves the whole scene across a reload", async () => {
    const { app, editor, input, target, automationProfile } = createHarness();
    const session = createSession(target, automationProfile, input);
    await app.openFixture("persistence-and-export");

    // Confirm the seeded nodes exist before the reload.
    await editor.node("Exportable frame");
    await editor.node("Exportable frame child");
    await editor.node("Persisted rectangle");

    await session.reload();

    // All three nodes still resolve by accessible name after re-hydration.
    await editor.node("Exportable frame");
    await editor.node("Exportable frame child");
    await (await editor.node("Persisted rectangle")).click();
    expect(await editor.selectedNames()).toEqual(["Persisted rectangle"]);
  });

  // Restart the app, reopen the same workspace, and confirm edits persist.
  // Pending: `session.launch()` returns to the picker and the ONLY way back into
  // the workspace is the fixture launcher, which deletes + rebuilds the store —
  // so a re-open deterministically discards prior edits (by design). Reload is
  // the sole persistence path the harness models today.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("reopens the same workspace with edits after a restart (launcher rebuilds)", async () => {
    const { app, editor, input, target, automationProfile } = createHarness();
    const session = createSession(target, automationProfile, input);
    await app.openFixture("persistence-and-export");
    await (await editor.node("Persisted rectangle")).click();
    await session.launch();
  });
});
