import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Renderer-canonical VISUAL suite — captures the `all-node-types` fixture (one
// of every NodeType) plus the selection chrome drawn over a selected node.
//
// Behavioral runs are HUMAN-GATED under the live WDIO stack; this file only has
// to typecheck under `pnpm --dir e2e check-types`. The scene is always located through
// ACCESSIBILITY (`editor.node(name)` resolves a canvas-scoped accessible name,
// `editor.canvas` the AX canvas root) — NEVER a pixel search.
//
// The baseline PNGs (`<spec>.e2e.snapshots/<visualBaselineKey>/<tag>.png`) and
// the mismatch tolerance are LIVE + human-reviewed; they are authored/updated
// by the gated runs, not committed by this spec.

describe("renderer visual — node types", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures every node type", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("all-node-types");

    // AX-locate a known node so the scene is materialized before capture.
    await editor.node("All types rectangle");
    await editor.canvas.matchVisual("renderer-node-types");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures selection chrome over a selected node", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("all-node-types");

    // Selecting through the accessible name draws the selection handles, whose
    // rendering is exactly what this capture pins.
    await (await editor.node("All types rectangle")).click();
    await editor.canvas.matchVisual("renderer-node-types-selection-chrome");
  });
});
