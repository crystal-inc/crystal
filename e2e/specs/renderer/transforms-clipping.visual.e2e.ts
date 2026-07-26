import { createHarness } from "../../harness/index.ts";
import { applyVisualProfile } from "../../harness/editor/visual/profile.ts";

// Renderer-canonical VISUAL suite — captures the `nested-rotated-clipped`
// fixture: a rotated `clipContent` frame nesting a second rotated clipping frame
// and a deep child, exercising a non-commuting grandparent → parent → child
// rotation chain plus clipping.
//
// Behavioral runs are HUMAN-GATED under the live WDIO stack; this file only has
// to typecheck under `pnpm --dir e2e check-types`. The scene is always located through
// ACCESSIBILITY (`editor.node(name)` / `editor.canvas`) — NEVER a pixel search.
//
// The baseline PNGs (`<spec>.e2e.snapshots/<visualBaselineKey>/<tag>.png`) and
// the mismatch tolerance are LIVE + human-reviewed; they are authored/updated
// by the gated runs, not committed by this spec.

describe("renderer visual — transforms and clipping", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures the rotated, nested, clipped hierarchy", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("nested-rotated-clipped");

    // AX-locate the outer frame so the rotated/clipped scene is materialized.
    await editor.node("Rotated outer frame");
    await editor.canvas.matchVisual("renderer-transforms-clipping");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("captures the deep clipped child with its projected selection chrome", async () => {
    const { app, editor, target, automationProfile } = createHarness();
    await applyVisualProfile(target, automationProfile);
    await app.openFixture("nested-rotated-clipped");

    // The child's handles project through the non-commuting rotation chain; the
    // selection render is what this capture pins.
    await (await editor.node("Deep child square")).click();
    await editor.canvas.matchVisual("renderer-clipping-deep-child-selected");
  });
});
